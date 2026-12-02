#include "SlzTarBz2.h"

#include <bzlib.h>
#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

#define BLOCK 512
#define PATH_MAX_LEN 4096

typedef struct {
  FILE *file;
  BZFILE *bz;
  int eof;
} Reader;

static void set_err(char *err, size_t len, const char *fmt, ...) {
  if (!err || len == 0) return;
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(err, len, fmt, ap);
  va_end(ap);
}

/* Read exactly n bytes (0 = ok, 1 = clean EOF before any byte, -1 = error/short). */
static int read_exact(Reader *r, void *buf, size_t n) {
  size_t got = 0;
  while (got < n) {
    int bzerr = BZ_OK;
    int k = BZ2_bzRead(&bzerr, r->bz, (char *)buf + got, (int)(n - got));
    if (bzerr != BZ_OK && bzerr != BZ_STREAM_END) return -1;
    got += (size_t)(k > 0 ? k : 0);
    if (bzerr == BZ_STREAM_END) {
      if (got == n) return 0;
      /* Concatenated bzip2 streams: reopen on the unused tail. */
      void *unused = NULL;
      int n_unused = 0;
      BZ2_bzReadGetUnused(&bzerr, r->bz, &unused, &n_unused);
      if (bzerr != BZ_OK) return -1;
      char tail[BZ_MAX_UNUSED];
      memcpy(tail, unused, (size_t)n_unused);
      BZ2_bzReadClose(&bzerr, r->bz);
      if (n_unused == 0 && feof(r->file)) {
        r->bz = NULL;
        r->eof = 1;
        return got == 0 ? 1 : -1;
      }
      r->bz = BZ2_bzReadOpen(&bzerr, r->file, 0, 0, tail, n_unused);
      if (bzerr != BZ_OK) return -1;
    }
  }
  return 0;
}

static unsigned long long parse_octal(const char *p, size_t n) {
  unsigned long long v = 0;
  size_t i = 0;
  /* GNU base-256 for huge sizes. */
  if (n > 0 && ((unsigned char)p[0] & 0x80)) {
    v = (unsigned char)p[0] & 0x7f;
    for (i = 1; i < n; i++) v = (v << 8) | (unsigned char)p[i];
    return v;
  }
  while (i < n && (p[i] == ' ' || p[i] == '\0')) i++;
  for (; i < n && p[i] >= '0' && p[i] <= '7'; i++) v = v * 8 + (unsigned long long)(p[i] - '0');
  return v;
}

/* Reject absolute paths and any ".." component. */
static int safe_path(const char *name) {
  if (name[0] == '/' || name[0] == '\0') return 0;
  const char *p = name;
  while (*p) {
    const char *slash = strchr(p, '/');
    size_t len = slash ? (size_t)(slash - p) : strlen(p);
    if (len == 2 && p[0] == '.' && p[1] == '.') return 0;
    if (!slash) break;
    p = slash + 1;
  }
  return 1;
}

static int mkdirs(char *path) {
  for (char *p = path + 1; *p; p++) {
    if (*p != '/') continue;
    *p = '\0';
    if (mkdir(path, 0755) != 0 && errno != EEXIST) {
      *p = '/';
      return -1;
    }
    *p = '/';
  }
  if (mkdir(path, 0755) != 0 && errno != EEXIST) return -1;
  return 0;
}

static int skip_bytes(Reader *r, unsigned long long n) {
  char buf[BLOCK * 16];
  while (n > 0) {
    size_t k = n > sizeof buf ? sizeof buf : (size_t)n;
    if (read_exact(r, buf, k) != 0) return -1;
    n -= k;
  }
  return 0;
}

static unsigned long long padded(unsigned long long size) {
  return (size + BLOCK - 1) / BLOCK * BLOCK;
}

/* Read a long-name / pax payload of `size` bytes into a fresh buffer. */
static char *read_payload(Reader *r, unsigned long long size) {
  if (size > 1024 * 1024) return NULL;
  char *buf = malloc((size_t)padded(size) + 1);
  if (!buf) return NULL;
  if (read_exact(r, buf, (size_t)padded(size)) != 0) {
    free(buf);
    return NULL;
  }
  buf[size] = '\0';
  return buf;
}

/* `path=` from pax records ("<len> key=value\n"...), or NULL. */
static char *pax_path(const char *data, unsigned long long size) {
  unsigned long long off = 0;
  while (off < size) {
    char *end = NULL;
    unsigned long long len = strtoull(data + off, &end, 10);
    if (!end || *end != ' ' || len == 0 || off + len > size) return NULL;
    const char *kv = end + 1;
    const char *rec_end = data + off + len;
    if ((size_t)(rec_end - kv) > 5 && strncmp(kv, "path=", 5) == 0) {
      size_t vlen = (size_t)(rec_end - (kv + 5));
      if (vlen > 0 && kv[5 + vlen - 1] == '\n') vlen--;
      char *out = malloc(vlen + 1);
      if (!out) return NULL;
      memcpy(out, kv + 5, vlen);
      out[vlen] = '\0';
      return out;
    }
    off += len;
  }
  return NULL;
}

int slz_extract_tar_bz2(const char *archive, const char *dest, volatile int *cancel, char *err,
                        size_t err_len) {
  Reader r = {0};
  int rc = -1;
  char *long_name = NULL;
  char header[BLOCK];
  char path[PATH_MAX_LEN];
  char *copy_buf = malloc(BLOCK * 128);
  r.file = fopen(archive, "rb");
  if (!r.file || !copy_buf) {
    set_err(err, err_len, "Cannot open %s", archive);
    goto done;
  }
  int bzerr = BZ_OK;
  r.bz = BZ2_bzReadOpen(&bzerr, r.file, 0, 0, NULL, 0);
  if (bzerr != BZ_OK) {
    set_err(err, err_len, "Not a bzip2 archive");
    goto done;
  }
  for (;;) {
    if (cancel && *cancel) {
      rc = -2;
      goto done;
    }
    int got = read_exact(&r, header, BLOCK);
    if (got == 1) break; /* end of data without the zero blocks */
    if (got != 0) {
      set_err(err, err_len, "Archive is truncated or corrupt");
      goto done;
    }
    int zero = 1;
    for (int i = 0; i < BLOCK; i++)
      if (header[i]) {
        zero = 0;
        break;
      }
    if (zero) break;
    unsigned long long size = parse_octal(header + 124, 12);
    char type = header[156];
    if (type == 'L' || type == 'x') {
      char *payload = read_payload(&r, size);
      if (!payload) {
        set_err(err, err_len, "Bad extended header");
        goto done;
      }
      free(long_name);
      long_name = type == 'L' ? payload : pax_path(payload, size);
      if (type == 'x') free(payload);
      continue;
    }
    if (type == 'g') {
      if (skip_bytes(&r, padded(size)) != 0) goto corrupt;
      continue;
    }
    char name[PATH_MAX_LEN];
    if (long_name) {
      snprintf(name, sizeof name, "%s", long_name);
      free(long_name);
      long_name = NULL;
    } else {
      char base[101], prefix[156];
      memcpy(base, header, 100);
      base[100] = '\0';
      memcpy(prefix, header + 345, 155);
      prefix[155] = '\0';
      if (prefix[0])
        snprintf(name, sizeof name, "%s/%s", prefix, base);
      else
        snprintf(name, sizeof name, "%s", base);
    }
    /* "./x" → "x"; trailing slashes off. */
    char *rel = name;
    while (rel[0] == '.' && rel[1] == '/') rel += 2;
    size_t rl = strlen(rel);
    while (rl > 0 && rel[rl - 1] == '/') rel[--rl] = '\0';
    if (rl == 0 || (rl == 1 && rel[0] == '.')) {
      if (skip_bytes(&r, padded(size)) != 0) goto corrupt;
      continue;
    }
    if (!safe_path(rel)) {
      set_err(err, err_len, "Unsafe path in archive: %s", rel);
      goto done;
    }
    snprintf(path, sizeof path, "%s/%s", dest, rel);
    if (type == '5') {
      if (mkdirs(path) != 0) {
        set_err(err, err_len, "Cannot create %s", rel);
        goto done;
      }
      continue;
    }
    if (type != '0' && type != '\0' && type != '7') {
      /* Links, devices, fifos: not in model archives; skipped. */
      if (skip_bytes(&r, padded(size)) != 0) goto corrupt;
      continue;
    }
    char *slash = strrchr(path, '/');
    if (slash) {
      *slash = '\0';
      int ok = mkdirs(path);
      *slash = '/';
      if (ok != 0) {
        set_err(err, err_len, "Cannot create the folder of %s", rel);
        goto done;
      }
    }
    FILE *out = fopen(path, "wb");
    if (!out) {
      set_err(err, err_len, "Cannot write %s", rel);
      goto done;
    }
    unsigned long long left = size;
    while (left > 0) {
      if (cancel && *cancel) {
        fclose(out);
        rc = -2;
        goto done;
      }
      size_t k = left > BLOCK * 128 ? BLOCK * 128 : (size_t)left;
      if (read_exact(&r, copy_buf, k) != 0 || fwrite(copy_buf, 1, k, out) != k) {
        fclose(out);
        goto corrupt;
      }
      left -= k;
    }
    if (fclose(out) != 0) {
      set_err(err, err_len, "Cannot write %s", rel);
      goto done;
    }
    if (skip_bytes(&r, padded(size) - size) != 0) goto corrupt;
  }
  rc = 0;
  goto done;
corrupt:
  set_err(err, err_len, "Archive is truncated or corrupt");
done:
  free(long_name);
  free(copy_buf);
  if (r.bz) BZ2_bzReadClose(&bzerr, r.bz);
  if (r.file) fclose(r.file);
  return rc;
}
