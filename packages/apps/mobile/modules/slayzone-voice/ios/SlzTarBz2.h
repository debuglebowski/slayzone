// Streaming .tar.bz2 extraction (libbz2 + a minimal tar reader) for the voice models.
#pragma once

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/**
 * Extract `archive` (.tar.bz2) into the existing directory `dest`. Regular files and
 * directories only (links and devices are skipped); entries that would land outside
 * `dest` fail the extraction. `*cancel` set non-zero stops it between blocks.
 * Returns 0 on success, -1 on failure (message in `err`), -2 when cancelled.
 */
int slz_extract_tar_bz2(const char *archive, const char *dest, volatile int *cancel, char *err,
                        size_t err_len);

#ifdef __cplusplus
}
#endif
