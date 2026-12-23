# Changelog


## v0.49.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.48.0...v0.49.0)

### 🚀 Enhancements

- **board:** Revision catch-up on reconnect, one remote board cache per hub ([08f34d221](https://github.com/debuglebowski/slayzone/commit/08f34d221))
- **direct-link:** Renew by extending the grant, batched per socket ([285b78a7e](https://github.com/debuglebowski/slayzone/commit/285b78a7e))
- **task:** Open a task page in one round trip, drop duplicate reads ([cee4e16b5](https://github.com/debuglebowski/slayzone/commit/cee4e16b5))
- **notify:** Events say what changed; refresh only that, on that hub ([bbf28a868](https://github.com/debuglebowski/slayzone/commit/bbf28a868))
- **reports:** Recent reports as a delta (reports.recentSince) ([8db103788](https://github.com/debuglebowski/slayzone/commit/8db103788))
- **slay-mode:** Open task on ⌘⇧O, message orchestrator on ⌘O ([f2baadf03](https://github.com/debuglebowski/slayzone/commit/f2baadf03))
- **chat:** Support all file types ([ab9c09a39](https://github.com/debuglebowski/slayzone/commit/ab9c09a39))
- **slay-mode:** Snooze selected queue tasks ([d0297abd1](https://github.com/debuglebowski/slayzone/commit/d0297abd1))
- **chat:** Show agent schedules (CronCreate) beside background jobs ([512c1ba0b](https://github.com/debuglebowski/slayzone/commit/512c1ba0b))
- **slay-mode:** Search and act on queue selections ([32f0bc1bb](https://github.com/debuglebowski/slayzone/commit/32f0bc1bb))
- **slay-mode:** Add task picker to queue menu ([d2a5b5d4e](https://github.com/debuglebowski/slayzone/commit/d2a5b5d4e))
- **artifacts:** Slay tasks artifacts open — show in existing panel ([3ccf10100](https://github.com/debuglebowski/slayzone/commit/3ccf10100))

### 🔥 Performance

- **hub:** Batch owner role checks, cache liveness statements ([2191fe8f2](https://github.com/debuglebowski/slayzone/commit/2191fe8f2))
- **remote-terminal:** Pipelined pty.write, output merging, backpressure ([08c6abb3a](https://github.com/debuglebowski/slayzone/commit/08c6abb3a))
- **terminal:** Several keystrokes in flight per session ([5e60790cf](https://github.com/debuglebowski/slayzone/commit/5e60790cf))
- **client:** Pushes instead of polls for agent dots, computers, review probes ([8bc3e0ae9](https://github.com/debuglebowski/slayzone/commit/8bc3e0ae9))
- **task-page:** Hidden task tabs' queries rest; repo list re-read once a minute ([1cd5d77f1](https://github.com/debuglebowski/slayzone/commit/1cd5d77f1))
- **terminal:** UseAgents and chat availability rest in hidden task tabs ([18b3934d9](https://github.com/debuglebowski/slayzone/commit/18b3934d9))
- **slay-mode:** Open dialogs instantly ([0173456e7](https://github.com/debuglebowski/slayzone/commit/0173456e7))
- **palette:** Open command palette instantly ([012a40487](https://github.com/debuglebowski/slayzone/commit/012a40487))

### 🩹 Fixes

- **mobile:** Stop push.register loop on token echo ([59c3d556c](https://github.com/debuglebowski/slayzone/commit/59c3d556c))
- Recover stalled remote task reads ([89d1db316](https://github.com/debuglebowski/slayzone/commit/89d1db316))
- **hub:** Targeted access invalidation on reparent/move; flush heartbeats on stop ([7a63521c7](https://github.com/debuglebowski/slayzone/commit/7a63521c7))
- **transport:** Stop self-inflicted hub socket drops + per-call metrics ([ca1c2a39b](https://github.com/debuglebowski/slayzone/commit/ca1c2a39b))
- **computer:** Report upgrade status only on change ([9cd98e5a7](https://github.com/debuglebowski/slayzone/commit/9cd98e5a7))
- **hub:** Aggregate read-only gh audit lines per user+computer per minute ([735e46a41](https://github.com/debuglebowski/slayzone/commit/735e46a41))
- **task-moves:** Read a hub's moves only when they may have changed ([57c24d31d](https://github.com/debuglebowski/slayzone/commit/57c24d31d))
- **api:** Keystroke "owns computer" cache no longer decides management ([bf088373a](https://github.com/debuglebowski/slayzone/commit/bf088373a))
- **browser:** Iframe in-page navigation no longer becomes the tab URL ([1a955bac0](https://github.com/debuglebowski/slayzone/commit/1a955bac0))
- **agents:** Switch CLI agent modes in place ([3cbed9f8f](https://github.com/debuglebowski/slayzone/commit/3cbed9f8f))
- **codex:** Retire prompts when their turn ends ([48f284465](https://github.com/debuglebowski/slayzone/commit/48f284465))
- **chat:** Settle approvals across mode changes ([5e3356281](https://github.com/debuglebowski/slayzone/commit/5e3356281))
- **ci:** Restore lint, hub backpressure, Linux builds and dependency audit ([#199](https://github.com/debuglebowski/slayzone/pull/199))
- **mobile:** Handle missing relative time on Hermes ([ee72167cd](https://github.com/debuglebowski/slayzone/commit/ee72167cd))
- **slay-mode:** Keep shortcuts on the active task ([5062ed7c9](https://github.com/debuglebowski/slayzone/commit/5062ed7c9))
- **slay-mode:** Make useSlayModeFocus compile under React Compiler ([2aed3b335](https://github.com/debuglebowski/slayzone/commit/2aed3b335))
- **browser:** Preserve native runtime.lastError ([f6ba99f4c](https://github.com/debuglebowski/slayzone/commit/f6ba99f4c))
- **chat:** Render plain-text email bullets as lists ([67bb7d1d2](https://github.com/debuglebowski/slayzone/commit/67bb7d1d2))
- **chat:** Display options flip at once, spinner while applying ([408086399](https://github.com/debuglebowski/slayzone/commit/408086399))
- **slay-mode:** Highlight selected queue rows ([6ca66011d](https://github.com/debuglebowski/slayzone/commit/6ca66011d))
- **agents:** No loader flips on open, reload or Slay Mode move ([9702756bb](https://github.com/debuglebowski/slayzone/commit/9702756bb))
- **slay-mode:** Keep tab browsers off the window under Slay Mode ([904c924e0](https://github.com/debuglebowski/slayzone/commit/904c924e0))
- **hub-image:** Flatten image, drop npm files left in base layer ([#202](https://github.com/debuglebowski/slayzone/pull/202))
- **hub-image:** Run main guard from workspace root ([#203](https://github.com/debuglebowski/slayzone/pull/203))
- **release:** Keep macOS from emptying a waiting Mac update ([1abce0791](https://github.com/debuglebowski/slayzone/commit/1abce0791))
- **slay-mode:** Unbind ⌘O from messaging ([b35c5afbc](https://github.com/debuglebowski/slayzone/commit/b35c5afbc))
- **chat:** One stuck agent file copy no longer blocks file cleanup ([f627537bf](https://github.com/debuglebowski/slayzone/commit/f627537bf))
- **chat:** Refuse any-type files on hubs that predate them ([1dc576fe9](https://github.com/debuglebowski/slayzone/commit/1dc576fe9))
- **chat:** Keep refusal text out of the hashed reducer sources ([61e2501a5](https://github.com/debuglebowski/slayzone/commit/61e2501a5))
- App bugs behind failing e2e tests, full suite green ([6fa41fac1](https://github.com/debuglebowski/slayzone/commit/6fa41fac1))
- **terminal:** Offline computer in its own pty.create field, codes unchanged for 0.48 apps ([e90c5815f](https://github.com/debuglebowski/slayzone/commit/e90c5815f))

### 🏡 Chore

- **nix:** Update sources to 0.48.0 ([251f8dcb3](https://github.com/debuglebowski/slayzone/commit/251f8dcb3))
- Merge remote task read recovery ([9010352fb](https://github.com/debuglebowski/slayzone/commit/9010352fb))
- Merge hub DB efficiency (batched owner checks, targeted access invalidation) ([748d716fc](https://github.com/debuglebowski/slayzone/commit/748d716fc))
- Merge transport fixes (self-inflicted socket drops, per-call metrics) ([b7c7fd06e](https://github.com/debuglebowski/slayzone/commit/b7c7fd06e))
- Merge keystroke pipelining (several writes in flight per session) ([e3026385a](https://github.com/debuglebowski/slayzone/commit/e3026385a))
- Merge fast task open (one round trip, no duplicate reads) ([9ac743227](https://github.com/debuglebowski/slayzone/commit/9ac743227))
- **api-compat:** Acknowledge gated new-client inputs and procedures ([90e4bfaa0](https://github.com/debuglebowski/slayzone/commit/90e4bfaa0))
- **mobile:** Bump iOS build number to 12 ([1d171772c](https://github.com/debuglebowski/slayzone/commit/1d171772c))
- **mobile:** Bump iOS build number to 13 ([7cf7ec717](https://github.com/debuglebowski/slayzone/commit/7cf7ec717))

### ✅ Tests

- **migrations:** V0.48.0 persona ([2ddb736d2](https://github.com/debuglebowski/slayzone/commit/2ddb736d2))
- **hub:** Owner-checks merges needsOne companions inside arrays ([13b63d7cc](https://github.com/debuglebowski/slayzone/commit/13b63d7cc))
- Stub setTaskPageReads in task/server mocks ([bb19d2a96](https://github.com/debuglebowski/slayzone/commit/bb19d2a96))
- Slay Mode tip shows ⌘⇧O ([e0492d67c](https://github.com/debuglebowski/slayzone/commit/e0492d67c))
- **e2e:** Message window on ⌘O ([d86da21dd](https://github.com/debuglebowski/slayzone/commit/d86da21dd))
- **terminal:** Register settled-flag suite ([e703f1c33](https://github.com/debuglebowski/slayzone/commit/e703f1c33))

### 🤖 CI

- Publish selected hub versions to GHCR on demand ([#198](https://github.com/debuglebowski/slayzone/pull/198))

### ❤️ Contributors

- Debuglebowski
- Kalle

## v0.48.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.47.0...v0.48.0)

### 🚀 Enhancements

- **superslay:** Tasks start setting — Unfocused or Focused ([441d738d0](https://github.com/debuglebowski/slayzone/commit/441d738d0))
- **rest:** Google app per hub, saved in Settings ([f2434489f](https://github.com/debuglebowski/slayzone/commit/f2434489f))
- **superslay:** Dragging the window leaves the task ([467924ad0](https://github.com/debuglebowski/slayzone/commit/467924ad0))
- **automations:** Add recurring tasks ([53f3fcb06](https://github.com/debuglebowski/slayzone/commit/53f3fcb06))
- **mac:** Bundle id zone.slay.app + passkeys profile; old feed bridges to v0.47.0 ([f6334670a](https://github.com/debuglebowski/slayzone/commit/f6334670a))
- **slay-mode:** Rename SuperSlay to Slay Mode ([3224441b3](https://github.com/debuglebowski/slayzone/commit/3224441b3))
- **slay-mode:** Drop prompt corner look ([0a1799831](https://github.com/debuglebowski/slayzone/commit/0a1799831))
- **slack:** Hub Slack app — /slay tasks, runs, channel links ([559c5bdc4](https://github.com/debuglebowski/slayzone/commit/559c5bdc4))
- **slay-mode:** Click on the header's empty space leaves the task ([111607f83](https://github.com/debuglebowski/slayzone/commit/111607f83))
- **diagnostics:** Record every toast shown, full text ([d36a530ed](https://github.com/debuglebowski/slayzone/commit/d36a530ed))
- **diagnostics:** Toast record keeps call site + text length ([c7c9707b4](https://github.com/debuglebowski/slayzone/commit/c7c9707b4))
- **slay-mode:** Add task edits and queue actions ([4940ae4ba](https://github.com/debuglebowski/slayzone/commit/4940ae4ba))
- **slack:** Slack runs never bypass — Claude in auto mode ([f123ea936](https://github.com/debuglebowski/slayzone/commit/f123ea936))
- **chat:** Folder-move card says worktree linked, adds Unlink + help ([649823749](https://github.com/debuglebowski/slayzone/commit/649823749))
- **task:** Done offers to remove the worktree and close/merge the PR ([fbd2ed023](https://github.com/debuglebowski/slayzone/commit/fbd2ed023))
- **chat:** Links as tinted chips with favicons ([198a61ed2](https://github.com/debuglebowski/slayzone/commit/198a61ed2))
- **task:** Done dialog's worktree/PR box as status rows with Keep/Remove and Keep/Close/Merge ([54b336976](https://github.com/debuglebowski/slayzone/commit/54b336976))
- **chat:** URL tooltips, project-tinted task chips, chip hover ([1e2cffedc](https://github.com/debuglebowski/slayzone/commit/1e2cffedc))
- **hub:** Sign-in on hub sockets + close-reason diagnostics ([2a450a4c5](https://github.com/debuglebowski/slayzone/commit/2a450a4c5))
- **home:** First-project empty state with Create project + GitHub/Linear start options ([89be810ae](https://github.com/debuglebowski/slayzone/commit/89be810ae))
- **browser:** Add inline 1Password sign-in ([e7bdf0109](https://github.com/debuglebowski/slayzone/commit/e7bdf0109))
- **task:** A message to a snoozed task's agent ends the snooze ([12199dba1](https://github.com/debuglebowski/slayzone/commit/12199dba1))
- **agents:** Sync CCS account profiles as Claude Code agents ([a5ee8fb19](https://github.com/debuglebowski/slayzone/commit/a5ee8fb19))
- **agents:** "Random" default agent picked from a chosen pool ([84528291b](https://github.com/debuglebowski/slayzone/commit/84528291b))
- **dev:** Enable 1Password sign-in ([d0621e2fb](https://github.com/debuglebowski/slayzone/commit/d0621e2fb))
- **settings:** Split Agents & providers into Agents and Providers pages ([d082fb86b](https://github.com/debuglebowski/slayzone/commit/d082fb86b))
- **slay-mode:** ⌘⇧N makes temp task in shown task's project, shows it ([2af645692](https://github.com/debuglebowski/slayzone/commit/2af645692))
- **cli:** Slay tasks artifacts screenshot for HTML artifacts ([1c105fdac](https://github.com/debuglebowski/slayzone/commit/1c105fdac))
- **browser:** Use 1Password in regular tabs ([a8145c826](https://github.com/debuglebowski/slayzone/commit/a8145c826))
- **settings:** Redesign Agents page; rename Providers to Agent providers ([018756fbd](https://github.com/debuglebowski/slayzone/commit/018756fbd))
- **browser:** Chrome.gcm + chrome.instanceID for panel extensions ([21ac53638](https://github.com/debuglebowski/slayzone/commit/21ac53638))
- **browser:** Share extension settings and actions ([bacc46988](https://github.com/debuglebowski/slayzone/commit/bacc46988))
- **browser:** Reuse Superhuman Mail in its panel ([c50590b0a](https://github.com/debuglebowski/slayzone/commit/c50590b0a))
- **settings:** Simplify extension controls ([7b482eabc](https://github.com/debuglebowski/slayzone/commit/7b482eabc))
- **chat:** Composer suggestions: chats-with-messages, same-as-prompt, live preview ([8085d322d](https://github.com/debuglebowski/slayzone/commit/8085d322d))
- **agents:** CCS profiles as chat providers ([89eeabdd0](https://github.com/debuglebowski/slayzone/commit/89eeabdd0))
- **settings:** Remove "Lock for projects" ([be1c0875f](https://github.com/debuglebowski/slayzone/commit/be1c0875f))
- **settings:** Composer suggestions as a list ([14d21f30c](https://github.com/debuglebowski/slayzone/commit/14d21f30c))

### 🩹 Fixes

- **browser:** Closing the browser panel ends its web views ([68a6f06f2](https://github.com/debuglebowski/slayzone/commit/68a6f06f2))
- **migrations:** Offline harness install skips pnpm 12.23 release-age recheck ([db15a86c3](https://github.com/debuglebowski/slayzone/commit/db15a86c3))
- **browser:** Task page opened again shows its saved browser tabs ([9d79b0506](https://github.com/debuglebowski/slayzone/commit/9d79b0506))
- **superslay:** A press outside the task leaves it, as ⇧Esc does ([bb074dab9](https://github.com/debuglebowski/slayzone/commit/bb074dab9))
- **ui:** Closing menu leaves focus where an item moved it ([de56774a6](https://github.com/debuglebowski/slayzone/commit/de56774a6))
- **ci:** Recurring tasks — compiler-safe save, api-compat acks, register tests ([397ed5c74](https://github.com/debuglebowski/slayzone/commit/397ed5c74))
- **ui:** Collapse long toast text behind Details ([fd0d322c3](https://github.com/debuglebowski/slayzone/commit/fd0d322c3))
- **ui:** Open long toast text in a Details dialog ([2783f4953](https://github.com/debuglebowski/slayzone/commit/2783f4953))
- **quit:** Re-quit from a later macrotask, not AppKit's before-quit emit ([e9011cd52](https://github.com/debuglebowski/slayzone/commit/e9011cd52))
- **slay-mode:** Panel shown again keeps its dragged width ([627239cbb](https://github.com/debuglebowski/slayzone/commit/627239cbb))
- **slay-mode:** Glow no longer runs out GPU tile memory ([ee7de9fe2](https://github.com/debuglebowski/slayzone/commit/ee7de9fe2))
- **ui:** Checked checkboxes show their fill in dark mode; Done dialog shows a branch named like its folder once ([f253e9298](https://github.com/debuglebowski/slayzone/commit/f253e9298))
- **rest:** Tasks list/search --project takes an id prefix, 404s an unknown one ([21c7affce](https://github.com/debuglebowski/slayzone/commit/21c7affce))
- **worktrees:** Repo discovery scoped by task, folder resolved on the hub ([240853b56](https://github.com/debuglebowski/slayzone/commit/240853b56))
- **reviews:** Skip computers that can't answer gh.account; choose the gh computer ([cc59ae6a9](https://github.com/debuglebowski/slayzone/commit/cc59ae6a9))
- **worktrees:** Task PR poll only while focused, backs off, stops when gh signed out ([03207716c](https://github.com/debuglebowski/slayzone/commit/03207716c))
- **transport,hub:** One hub subscription per event per socket; /trpc heartbeat ([82de8a537](https://github.com/debuglebowski/slayzone/commit/82de8a537))
- **warm-pool:** Warm agents respect computer pool capacity ([432200477](https://github.com/debuglebowski/slayzone/commit/432200477))
- **agents:** Hub stops temporary task agents on tab close; name warm ids ([88824c206](https://github.com/debuglebowski/slayzone/commit/88824c206))
- **skills:** Use CLI worktree cleanup ([fa83fac2f](https://github.com/debuglebowski/slayzone/commit/fa83fac2f))
- **chat:** Claude liveness probe so silent file writes aren't watchdog-killed ([aa1915d0d](https://github.com/debuglebowski/slayzone/commit/aa1915d0d))
- **codex-chat:** Effort pill shows the effort Codex runs ([d698075f9](https://github.com/debuglebowski/slayzone/commit/d698075f9))
- **chat:** Effort pill shows the effort the agent runs when none chosen ([d35011b59](https://github.com/debuglebowski/slayzone/commit/d35011b59))
- **ci:** Document older hub compatibility ([ea8f302a6](https://github.com/debuglebowski/slayzone/commit/ea8f302a6))
- **agents:** Temporary task agent auto-starts only while its tab is open ([e9850510b](https://github.com/debuglebowski/slayzone/commit/e9850510b))
- **chat:** Erasure no longer livelocks the computer or blocks chat opens ([68d778432](https://github.com/debuglebowski/slayzone/commit/68d778432))
- **ci:** Register tests and CCS fallback ([32914f119](https://github.com/debuglebowski/slayzone/commit/32914f119))
- **browser:** Hide native views behind Settings ([9a87c129f](https://github.com/debuglebowski/slayzone/commit/9a87c129f))
- **settings:** Inline browser extensions ([eecc0141e](https://github.com/debuglebowski/slayzone/commit/eecc0141e))
- **settings:** Use sidebar shortcut export ([5ce94467a](https://github.com/debuglebowski/slayzone/commit/5ce94467a))
- **browser:** Compile extension action cleanup ([b89005f92](https://github.com/debuglebowski/slayzone/commit/b89005f92))
- **api:** Classify CCS sync access ([831eaac0f](https://github.com/debuglebowski/slayzone/commit/831eaac0f))
- **zoom:** Cmd/Ctrl+wheel no longer zooms whole app ([8f3b5eddc](https://github.com/debuglebowski/slayzone/commit/8f3b5eddc))
- **shortcuts:** Relay ⇧Esc out of artifact frames ([d83955db4](https://github.com/debuglebowski/slayzone/commit/d83955db4))
- **browser:** Recover Superhuman’s missing worker ([e552f14db](https://github.com/debuglebowski/slayzone/commit/e552f14db))
- Reduce remote task open latency ([421ff050f](https://github.com/debuglebowski/slayzone/commit/421ff050f))
- **snooze:** Yearless dates are the next one ahead in day-first regions ([51f143707](https://github.com/debuglebowski/slayzone/commit/51f143707))
- **ci:** Green main before release ([ccf32d229](https://github.com/debuglebowski/slayzone/commit/ccf32d229))

### 🏡 Chore

- **nix:** Update sources to 0.47.0 ([d09c1b946](https://github.com/debuglebowski/slayzone/commit/d09c1b946))

### ✅ Tests

- **migrations:** V0.47.0 persona ([46c016da6](https://github.com/debuglebowski/slayzone/commit/46c016da6))
- **browser:** Panel helpers wait for the task page to load before ⌘B ([09fcac299](https://github.com/debuglebowski/slayzone/commit/09fcac299))
- **slay-mode:** ⌘⇧D test confirms the Done dialog first ([a30f7d9a5](https://github.com/debuglebowski/slayzone/commit/a30f7d9a5))
- **migrations:** Persona p21 expected at v264 (slay-mode rename) ([c256c272b](https://github.com/debuglebowski/slayzone/commit/c256c272b))
- Register 12 existing unit suites ([f11a7787f](https://github.com/debuglebowski/slayzone/commit/f11a7787f))
- Align fixtures with current app contracts ([defa4d117](https://github.com/debuglebowski/slayzone/commit/defa4d117))
- **browser:** Run worker preloads in Linux CI ([51a6f74a9](https://github.com/debuglebowski/slayzone/commit/51a6f74a9))

### ❤️ Contributors

- Debuglebowski

## v0.47.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.46.0...v0.47.0)

### 🚀 Enhancements

- **voice:** Grouped radio list for the voice picker ([9e476d939](https://github.com/debuglebowski/slayzone/commit/9e476d939))
- **skills:** Slay-orchestrate in the library, report guidance, repo skills in sync ([34e2e7e94](https://github.com/debuglebowski/slayzone/commit/34e2e7e94))
- **leaderboard:** Nudge the sidebar Leaderboard button ([e8e474d0e](https://github.com/debuglebowski/slayzone/commit/e8e474d0e))
- **cli:** Slay tasks worktree creates and links a task worktree ([2f97452aa](https://github.com/debuglebowski/slayzone/commit/2f97452aa))
- **reports:** Done, waiting and blocked status reports ([504303b9a](https://github.com/debuglebowski/slayzone/commit/504303b9a))
- **agents:** Stop hook asks agents to slay report before ending a turn ([102fa1561](https://github.com/debuglebowski/slayzone/commit/102fa1561))
- **agents:** Optional report enforcement with a mid-turn report nudge ([1e138cccc](https://github.com/debuglebowski/slayzone/commit/1e138cccc))
- **sidebar:** Projects block can show picked projects only ([241023807](https://github.com/debuglebowski/slayzone/commit/241023807))
- **sidebar:** Project folders per space ([e457d762f](https://github.com/debuglebowski/slayzone/commit/e457d762f))
- **sidebar:** Fold tree status groups, persisted ([694cbeda0](https://github.com/debuglebowski/slayzone/commit/694cbeda0))
- **sidebar:** Separators in the space switcher ([038f2dc28](https://github.com/debuglebowski/slayzone/commit/038f2dc28))
- **agents:** Pause agent + shut down chat agents ([cc18489a9](https://github.com/debuglebowski/slayzone/commit/cc18489a9))
- **sidebar:** Paused group in agent grouping ([11f76e183](https://github.com/debuglebowski/slayzone/commit/11f76e183))
- **task:** Title row shows parent and project chips after the title ([a0b30276e](https://github.com/debuglebowski/slayzone/commit/a0b30276e))
- **task:** Manual Mark read button; auto-read on open opt-in ([18738de12](https://github.com/debuglebowski/slayzone/commit/18738de12))
- **inbox:** Show asking task's activity or chat beside the question ([823ec56a5](https://github.com/debuglebowski/slayzone/commit/823ec56a5))
- **git:** Git header actions go icon-only when narrow ([b071cb5f0](https://github.com/debuglebowski/slayzone/commit/b071cb5f0))
- **worktrees:** Redesigned PR panel; merged PR marks task done ([338196ebd](https://github.com/debuglebowski/slayzone/commit/338196ebd))
- **sidebar:** Tasks block separate groups for any grouping + group order ([96d5d4c7e](https://github.com/debuglebowski/slayzone/commit/96d5d4c7e))
- **worktrees:** Per-project override for PR merge → done ([d9c1383a8](https://github.com/debuglebowski/slayzone/commit/d9c1383a8))
- **worktrees:** PR panel heading scale; e2e for merge → done ([32ec40896](https://github.com/debuglebowski/slayzone/commit/32ec40896))
- **task:** Pull request panel + PR chip in the task title row ([d84f3f5ea](https://github.com/debuglebowski/slayzone/commit/d84f3f5ea))
- **reviews:** Cross-project review PR data (phase 1) ([1ed92c4cb](https://github.com/debuglebowski/slayzone/commit/1ed92c4cb))
- **sidebar:** Reviews space block (phase 3) ([b04b2c334](https://github.com/debuglebowski/slayzone/commit/b04b2c334))
- **reviews:** Pull requests view panel (phase 2) ([b8e8c8172](https://github.com/debuglebowski/slayzone/commit/b8e8c8172))
- **reviews:** Open the Reviews view from the sidebar block ([ebec98874](https://github.com/debuglebowski/slayzone/commit/ebec98874))
- **reviews:** Notify on new review requests ([ca35b5e44](https://github.com/debuglebowski/slayzone/commit/ca35b5e44))
- **tasks:** Offer to complete open subtasks when a parent is marked done ([21681fbbd](https://github.com/debuglebowski/slayzone/commit/21681fbbd))
- **worktrees:** PR panel re-request review, fold activity cards ([6c8b75bd0](https://github.com/debuglebowski/slayzone/commit/6c8b75bd0))
- **artifacts:** Link artifacts between tasks ([edbee576b](https://github.com/debuglebowski/slayzone/commit/edbee576b))
- **artifacts:** Make linked artifacts stand out ([9623682c3](https://github.com/debuglebowski/slayzone/commit/9623682c3))
- **artifacts:** Linked artifacts in the info color ([a4ba59f0d](https://github.com/debuglebowski/slayzone/commit/a4ba59f0d))
- **artifacts:** Linked artifacts in the warning (amber) color ([22a2097be](https://github.com/debuglebowski/slayzone/commit/22a2097be))
- **views:** Portal panel shows a task's whole page ([4900ab3d7](https://github.com/debuglebowski/slayzone/commit/4900ab3d7))
- **chat:** Auto-decline unanswered Claude removal check after 2 min ([705821839](https://github.com/debuglebowski/slayzone/commit/705821839))
- **pr:** Redesign PR panel ([b2f67c3b3](https://github.com/debuglebowski/slayzone/commit/b2f67c3b3))
- **task:** Close removes any panel, built-in ones too ([10c27148d](https://github.com/debuglebowski/slayzone/commit/10c27148d))
- **pr:** Reviews view matches new PR panel ([6f176026f](https://github.com/debuglebowski/slayzone/commit/6f176026f))
- **browser:** Wheel zoom + pinnable browser menu ([93ca7dabb](https://github.com/debuglebowski/slayzone/commit/93ca7dabb))
- **pr:** Watch PR wakes the task's agent when its PR changes ([4a418e344](https://github.com/debuglebowski/slayzone/commit/4a418e344))
- **tasks:** Triage status and Triage view ([6931dc203](https://github.com/debuglebowski/slayzone/commit/6931dc203))
- **pr:** Move a task with its PR (PR phase → status mapping) ([522deee6d](https://github.com/debuglebowski/slayzone/commit/522deee6d))
- **tasks:** Task estimates ([892b0c1b1](https://github.com/debuglebowski/slayzone/commit/892b0c1b1))
- **triage:** Mark duplicate links both tasks ([03b286507](https://github.com/debuglebowski/slayzone/commit/03b286507))
- **pr-view:** Show changes since your last review ([58f5108ce](https://github.com/debuglebowski/slayzone/commit/58f5108ce))
- **tasks:** Complete dialog picks subtasks and handles pinned tasks ([fdeadaa17](https://github.com/debuglebowski/slayzone/commit/fdeadaa17))
- **sidebar:** Needs you lists newest first, with age ([7c040ed3c](https://github.com/debuglebowski/slayzone/commit/7c040ed3c))
- **settings:** Regroup nav into Interface, Workflow, Panels, App ([6f87e627b](https://github.com/debuglebowski/slayzone/commit/6f87e627b))
- **sidebar:** Agent grouping lists Needs you / Idle newest first ([149ab6d1d](https://github.com/debuglebowski/slayzone/commit/149ab6d1d))
- **sidebar:** New arrivals setting (top/bottom/in place) + arrival glow ([08d753ec4](https://github.com/debuglebowski/slayzone/commit/08d753ec4))
- **sidebar:** Tasks block Waiting time row switch ([6eba1802f](https://github.com/debuglebowski/slayzone/commit/6eba1802f))
- **sidebar:** Time on every Tasks row (state-aware) ([14c275ea9](https://github.com/debuglebowski/slayzone/commit/14c275ea9))
- **sidebar:** Snoozed separate group ([f6c7ae193](https://github.com/debuglebowski/slayzone/commit/f6c7ae193))
- **computers:** Switch a task's computer at once when nothing has to move ([88ce86bd0](https://github.com/debuglebowski/slayzone/commit/88ce86bd0))
- **tasks:** Task findings, phase 1: PRs the agent opened outside SlayZone ([2f5c18844](https://github.com/debuglebowski/slayzone/commit/2f5c18844))
- **tasks:** Task findings, phase 2: an agent switching a shared folder's branch ([ced60daad](https://github.com/debuglebowski/slayzone/commit/ced60daad))
- **tasks:** Task findings, phase 3: worktrees an agent made itself ([a2f35a6e7](https://github.com/debuglebowski/slayzone/commit/a2f35a6e7))
- **tasks:** Task findings, phase 4: links the agent printed ([0b47306c6](https://github.com/debuglebowski/slayzone/commit/0b47306c6))
- **tasks:** Task findings, phase 5: findings CLI and per-kind settings ([dcec72c27](https://github.com/debuglebowski/slayzone/commit/dcec72c27))
- **chat:** Static suggestion badges above composer ([#195](https://github.com/debuglebowski/slayzone/pull/195))
- **chat:** Answer AskUserQuestion in the composer ([acef9bda7](https://github.com/debuglebowski/slayzone/commit/acef9bda7))
- **settings:** Task-view color scheme (darker main, gray sidebar + cards) ([8a7be5b5b](https://github.com/debuglebowski/slayzone/commit/8a7be5b5b))
- **ui:** Shared IconTip in @slayzone/ui ([211a0fb29](https://github.com/debuglebowski/slayzone/commit/211a0fb29))
- **pr:** Ready for review action for draft PRs ([9bfb7b3f7](https://github.com/debuglebowski/slayzone/commit/9bfb7b3f7))
- **inbox:** Question list toggle, j/k asks, option highlight, artifacts card ([89c9846c8](https://github.com/debuglebowski/slayzone/commit/89c9846c8))
- **superslay:** Phase 1, the waiting queue, settings and session tally ([4f9cdf738](https://github.com/debuglebowski/slayzone/commit/4f9cdf738))
- **superslay:** Phase 2, the full-window view and Settings › SuperSlay ([888e2e4fc](https://github.com/debuglebowski/slayzone/commit/888e2e4fc))
- **superslay:** Phase 3, the ⚡ sidebar button with its waiting count ([e1f8c8705](https://github.com/debuglebowski/slayzone/commit/e1f8c8705))
- **superslay:** Phase 4, the rail's ⚡ and holding a task you haven't touched ([738d3109e](https://github.com/debuglebowski/slayzone/commit/738d3109e))
- **superslay:** ⇧⌘S enters SuperSlay; the Artifacts sidebar moves to ⇧⌘X ([607d34616](https://github.com/debuglebowski/slayzone/commit/607d34616))
- **api:** Gate the new procedures on hub features so this app works on older hubs ([6b3a681b9](https://github.com/debuglebowski/slayzone/commit/6b3a681b9))
- **pr:** Pending review drafts, reviews pinned to the reviewed head ([994623798](https://github.com/debuglebowski/slayzone/commit/994623798))
- **sidebar:** Sub-task hierarchy option for Tasks blocks ([540ecc8a7](https://github.com/debuglebowski/slayzone/commit/540ecc8a7))
- **sidebar:** Footer shows label only on active button ([af9141c19](https://github.com/debuglebowski/slayzone/commit/af9141c19))
- **refs:** Rich refs everywhere — more kinds, more surfaces, @ suggest, backlinks ([58b0118f5](https://github.com/debuglebowski/slayzone/commit/58b0118f5))
- **chat:** Background sub-agent trigger reads "After X finished" ([935417ba3](https://github.com/debuglebowski/slayzone/commit/935417ba3))
- **snooze:** Tomorrow preset says its wake time; menus show date + time ([9263b87ce](https://github.com/debuglebowski/slayzone/commit/9263b87ce))
- **snooze:** Day-anchored snoozes wake at 08:00, on the minute ([0a1343fd7](https://github.com/debuglebowski/slayzone/commit/0a1343fd7))
- **task:** Snooze button beside Mark read in task header ([693c8696f](https://github.com/debuglebowski/slayzone/commit/693c8696f))
- **snooze:** 'Next 08:00 · Thu' replaces 'Tomorrow' ([ceec87222](https://github.com/debuglebowski/slayzone/commit/ceec87222))
- **chat:** Compact answered-question row — answer first, tag only when open ([fcb24d4c6](https://github.com/debuglebowski/slayzone/commit/fcb24d4c6))
- **chat:** Answered question collapses to the answer alone ([8a8b03f0f](https://github.com/debuglebowski/slayzone/commit/8a8b03f0f))
- **chat:** Answered question opens to question + options table ([764b9df98](https://github.com/debuglebowski/slayzone/commit/764b9df98))
- **snooze:** One snooze dialog — type a time or pick a preset ([cd971e4e4](https://github.com/debuglebowski/slayzone/commit/cd971e4e4))
- **snooze:** Superhuman-style snooze dialog ([8b0aa18c6](https://github.com/debuglebowski/slayzone/commit/8b0aa18c6))
- **spaces:** Tasks block conditions + folding settings with explainers ([0c76d1e16](https://github.com/debuglebowski/slayzone/commit/0c76d1e16))
- **superslay:** Hide macOS window buttons, title at left edge ([cd1e508cb](https://github.com/debuglebowski/slayzone/commit/cd1e508cb))
- **terminal:** Track background servers and waiting-on-user signals ([9a867aafb](https://github.com/debuglebowski/slayzone/commit/9a867aafb))
- **task:** Store acknowledged beside the unread flag ([5710984f5](https://github.com/debuglebowski/slayzone/commit/5710984f5))
- **terminal:** Publish blockers (awaitingUser + waitingOn) to clients ([42d7ba8f0](https://github.com/debuglebowski/slayzone/commit/42d7ba8f0))
- **sidebar:** One shared agent group for sidebar and SuperSlay ([c91600eb3](https://github.com/debuglebowski/slayzone/commit/c91600eb3))
- **task:** Acknowledge action and a Needs-you app badge ([b13a38501](https://github.com/debuglebowski/slayzone/commit/b13a38501))
- **mobile:** Shared agent groups, blockers and Acknowledge ([92a158113](https://github.com/debuglebowski/slayzone/commit/92a158113))
- **chat:** Publish chat blockers (awaitingUser + waitingOn) to clients ([efadd7b2c](https://github.com/debuglebowski/slayzone/commit/efadd7b2c))
- **superslay:** Reason checklist with marks, hints, counts ([12af14e9a](https://github.com/debuglebowski/slayzone/commit/12af14e9a))
- **task:** Opening a task always clears unread; drop "Mark tasks read" ([c610f72d6](https://github.com/debuglebowski/slayzone/commit/c610f72d6))
- **agents:** Every task entering Needs you is marked unread ([4cfb4951f](https://github.com/debuglebowski/slayzone/commit/4cfb4951f))
- **spaces:** Projects block filters by conditions; every block same settings look ([e49e0e924](https://github.com/debuglebowski/slayzone/commit/e49e0e924))
- **snooze:** Snoozed tasks are just snoozed; the hub wakes them into Needs you ([c4fa6c0fa](https://github.com/debuglebowski/slayzone/commit/c4fa6c0fa))
- **spaces:** Conditions line up with the settings' control column; wider settings popover ([a26f45394](https://github.com/debuglebowski/slayzone/commit/a26f45394))
- **superslay:** Queue, Task, Agent panels; project glow; keyboard modes ([7c1fbd617](https://github.com/debuglebowski/slayzone/commit/7c1fbd617))
- **attention:** Any claude turn clears Acknowledge, no user-input gate ([370478d60](https://github.com/debuglebowski/slayzone/commit/370478d60))
- **superslay:** Rules for which tasks and in what order ([2d48cfd66](https://github.com/debuglebowski/slayzone/commit/2d48cfd66))
- **push:** Phone pushes follow Needs you, not unread ([930c7b606](https://github.com/debuglebowski/slayzone/commit/930c7b606))
- **terminal:** Publish background subagents and Monitors with the job count ([98965923b](https://github.com/debuglebowski/slayzone/commit/98965923b))
- **mobile:** Main-agent dot, unread diamond, background marker on cards ([d2f36d9b5](https://github.com/debuglebowski/slayzone/commit/d2f36d9b5))
- **task-row:** Main-agent dot, unread diamond, background marker; no Paused group ([154881891](https://github.com/debuglebowski/slayzone/commit/154881891))
- **task:** Closing a task acknowledges it ([c33eb9deb](https://github.com/debuglebowski/slayzone/commit/c33eb9deb))
- **superslay:** Corner name, a different look each opening ([e3c12cd65](https://github.com/debuglebowski/slayzone/commit/e3c12cd65))
- **agents:** Header actions become pinnable ⋯ items ([ff966b065](https://github.com/debuglebowski/slayzone/commit/ff966b065))
- **superslay:** Set session length from the header clock ([436bb4585](https://github.com/debuglebowski/slayzone/commit/436bb4585))
- **task:** Snooze until other tasks reach a state ([a8b8cde92](https://github.com/debuglebowski/slayzone/commit/a8b8cde92))
- **superslay:** Running count in header stats ([711be58eb](https://github.com/debuglebowski/slayzone/commit/711be58eb))
- **superslay:** Chevron on the header clock shows it opens a menu ([664eb0edf](https://github.com/debuglebowski/slayzone/commit/664eb0edf))
- **superslay:** Leave a task out of SuperSlay ([5cc8bd5f9](https://github.com/debuglebowski/slayzone/commit/5cc8bd5f9))
- **task:** Change-computer dialog as a route — steps + per-agent status ([6aa1a0550](https://github.com/debuglebowski/slayzone/commit/6aa1a0550))
- **superslay:** Header clock shows just the time, no "left" ([477d5e430](https://github.com/debuglebowski/slayzone/commit/477d5e430))
- **superslay:** Put SuperSlay behind a Labs flag ([e62669854](https://github.com/debuglebowski/slayzone/commit/e62669854))
- **superslay:** Message bar to the orchestrator without its panel ([4ac824448](https://github.com/debuglebowski/slayzone/commit/4ac824448))
- **cli:** Slay tasks update --needs-attention / --no-needs-attention ([ce4e7134c](https://github.com/debuglebowski/slayzone/commit/ce4e7134c))
- **superslay:** Rate limit bars right of the title ([3d2392141](https://github.com/debuglebowski/slayzone/commit/3d2392141))
- **superslay:** How SuperSlay works guide ([1c0a21bb6](https://github.com/debuglebowski/slayzone/commit/1c0a21bb6))
- **superslay:** Panels drag and drop like a task's ([9f1fa0eda](https://github.com/debuglebowski/slayzone/commit/9f1fa0eda))
- **task:** Blockers wait for a state and clear themselves ([055c55209](https://github.com/debuglebowski/slayzone/commit/055c55209))
- **task:** Regroup task menu; "Hide from SuperSlay" ([913485976](https://github.com/debuglebowski/slayzone/commit/913485976))
- **superslay:** Message window shows orchestrator's real agent ([6de102f1d](https://github.com/debuglebowski/slayzone/commit/6de102f1d))
- **reports:** Sunset slay report except an optional note ([1a609e90e](https://github.com/debuglebowski/slayzone/commit/1a609e90e))
- **superslay:** Task actions in the header — Acknowledge, Snooze, Blocked, Done ([0fa1fceb5](https://github.com/debuglebowski/slayzone/commit/0fa1fceb5))
- **superslay:** Every task shows unfocused, keys stay on SuperSlay until ⏎ ([fa8b33f2d](https://github.com/debuglebowski/slayzone/commit/fa8b33f2d))
- **keys:** ⇧Esc unfocuses every panel; single keys act on the task ([1a3a350ee](https://github.com/debuglebowski/slayzone/commit/1a3a350ee))
- **superslay:** All but the task dims while the keys are the task's ([5297ae305](https://github.com/debuglebowski/slayzone/commit/5297ae305))
- **agents:** Compact agent panels drop the tab bar, History in their header ([ee3fe5137](https://github.com/debuglebowski/slayzone/commit/ee3fe5137))
- **superslay:** History panel + undo/redo of actions ([13e55721a](https://github.com/debuglebowski/slayzone/commit/13e55721a))
- **agents:** Compact agent panels keep the agent's ⋯ menu in their header ([fc4a40114](https://github.com/debuglebowski/slayzone/commit/fc4a40114))
- **superslay:** Message window logs sent messages, Sent/Pending ([1bd5a5367](https://github.com/debuglebowski/slayzone/commit/1bd5a5367))
- **agents:** Compact agent panel headers follow the header pins ([938ba0b4d](https://github.com/debuglebowski/slayzone/commit/938ba0b4d))
- **mcp:** Tools carry titles and read/destroy hints ([c6f555d54](https://github.com/debuglebowski/slayzone/commit/c6f555d54))
- **hub:** Claude app connects to a hub over MCP OAuth ([8e88892bd](https://github.com/debuglebowski/slayzone/commit/8e88892bd))
- **settings:** Connected apps lists and disconnects your AI apps ([c5e280a14](https://github.com/debuglebowski/slayzone/commit/c5e280a14))
- **api:** REST routes for running agents, pausing one, recent reports ([08df0221c](https://github.com/debuglebowski/slayzone/commit/08df0221c))
- **mcp:** The Claude app runs SlayZone: tasks, agents, files by name ([9ca6df10e](https://github.com/debuglebowski/slayzone/commit/9ca6df10e))
- **superslay:** Blocked works like Snooze — on tasks, note, look again ([daa688c5b](https://github.com/debuglebowski/slayzone/commit/daa688c5b))
- **superslay:** Blocked dialog — Task or Reason tab, fallback time in both ([38af44443](https://github.com/debuglebowski/slayzone/commit/38af44443))
- **superslay:** Blocked tabs as cards, Tab switches ([f8a68e598](https://github.com/debuglebowski/slayzone/commit/f8a68e598))
- **superslay:** Blocked — ⌘1/⌘2 pick tab, Tab jumps to 'at the latest', its own section with presets ([b7aad1a13](https://github.com/debuglebowski/slayzone/commit/b7aad1a13))
- **superslay:** History panel as a timeline ([3d423e592](https://github.com/debuglebowski/slayzone/commit/3d423e592))
- **task:** Task picker — status, project, open+recent first, match highlight, picks as cards ([9b38d1bef](https://github.com/debuglebowski/slayzone/commit/9b38d1bef))
- **superslay:** Tooltips on every control, with keys as bound ([e7e56ef91](https://github.com/debuglebowski/slayzone/commit/e7e56ef91))
- **superslay:** Message window takes images — paste, drop, 📎 ([9c4e70d69](https://github.com/debuglebowski/slayzone/commit/9c4e70d69))
- **superslay:** Blocked dialog redesign — raised cards, header badge, key legend footer ([a45c449d8](https://github.com/debuglebowski/slayzone/commit/a45c449d8))
- **rest:** Rest model for SuperSlay breaks ([57903cb28](https://github.com/debuglebowski/slayzone/commit/57903cb28))
- **agents:** New tasks start in Needs you ([01b90c984](https://github.com/debuglebowski/slayzone/commit/01b90c984))
- **rest:** Settings › Rest — rhythm levers, breaks editor, live preview ([183fffd11](https://github.com/debuglebowski/slayzone/commit/183fffd11))
- **rest:** Rest log on hub, desktop idle, pushed rest state ([8565de880](https://github.com/debuglebowski/slayzone/commit/8565de880))
- **superslay:** Spotlight (S) — the task alone, centered at a reading width ([117b5ac6e](https://github.com/debuglebowski/slayzone/commit/117b5ac6e))
- **terminal:** A sent chat message reads as working at once ([a38488da5](https://github.com/debuglebowski/slayzone/commit/a38488da5))
- **rest:** SuperSlay rest meter, break pill, break screen ([631ae8518](https://github.com/debuglebowski/slayzone/commit/631ae8518))
- **superslay:** Toast for every action, with Undo ([64a3fd7eb](https://github.com/debuglebowski/slayzone/commit/64a3fd7eb))
- **mcp:** Approvals get their own tool; agent-driving tools marked risky ([63b8b341e](https://github.com/debuglebowski/slayzone/commit/63b8b341e))
- **superslay:** Spotlight caps width only for agent alone, at 1320px ([6d58cf265](https://github.com/debuglebowski/slayzone/commit/6d58cf265))
- **cli:** Slay across every hub the app is connected to ([5fd3faf8c](https://github.com/debuglebowski/slayzone/commit/5fd3faf8c))
- **superslay:** Smart sort rule — weighted queue order ([12dafccb1](https://github.com/debuglebowski/slayzone/commit/12dafccb1))
- **rest:** Google Calendar, read only, for SuperSlay rest ([02e9a5d2e](https://github.com/debuglebowski/slayzone/commit/02e9a5d2e))
- **superslay:** Exit/Back icon-only, spotlight toggle beside it ([9c0537b4b](https://github.com/debuglebowski/slayzone/commit/9c0537b4b))
- **superslay:** Slide between tasks, queue-directed ([30c959767](https://github.com/debuglebowski/slayzone/commit/30c959767))
- **rest:** Calendar rules editor, next event, Timeline lane ([ae28252ac](https://github.com/debuglebowski/slayzone/commit/ae28252ac))
- **superslay:** Exit/Back icon-only, spotlight toggle beside it ([4bb17a51f](https://github.com/debuglebowski/slayzone/commit/4bb17a51f))
- **superslay:** Triage mode; Inbox tasks out of Needs you until accepted ([6dc4104ea](https://github.com/debuglebowski/slayzone/commit/6dc4104ea))
- **superslay:** Slide tasks vertically (forward = up) ([ef4bf76c2](https://github.com/debuglebowski/slayzone/commit/ef4bf76c2))
- **superslay:** Slide setting (up/down, sideways, off) ([05b70ef2a](https://github.com/debuglebowski/slayzone/commit/05b70ef2a))
- **chat:** "Show messages outside Activities" display setting ([7c445f724](https://github.com/debuglebowski/slayzone/commit/7c445f724))
- **superslay:** Queue panel Snoozed + Blocked groups ([f17366651](https://github.com/debuglebowski/slayzone/commit/f17366651))
- **artifacts:** ⇧⌘X opens the artifacts panel, sidebar closed ([5a58d7302](https://github.com/debuglebowski/slayzone/commit/5a58d7302))
- **cli:** Slay tasks view shows worktree + base dir, --json ([2d0e83f8f](https://github.com/debuglebowski/slayzone/commit/2d0e83f8f))
- **chat:** Waiting-for-computer line shows phase + elapsed time ([5ddd91120](https://github.com/debuglebowski/slayzone/commit/5ddd91120))
- **superslay:** Queue Snoozed/Blocked folded; right-click Unsnooze/Unblock ([892078a5e](https://github.com/debuglebowski/slayzone/commit/892078a5e))
- **chat:** Waiting card with steps, agents started, place in line ([a7d9f63fa](https://github.com/debuglebowski/slayzone/commit/a7d9f63fa))
- **mac:** Bundle id zone.slay.app (passkeys profile's App ID) ([f6739d52c](https://github.com/debuglebowski/slayzone/commit/f6739d52c))
- **dev:** Passkeys in the dev app (SLAYZONE_DEV_PROVISIONING_PROFILE_PATH) ([e7ddf9ef7](https://github.com/debuglebowski/slayzone/commit/e7ddf9ef7))
- **dev:** Passkeys profile path from .env.local / .env ([b1df377da](https://github.com/debuglebowski/slayzone/commit/b1df377da))
- **task:** Blocking acknowledges; unblocking asks again; any-blocker match ([d517acf9b](https://github.com/debuglebowski/slayzone/commit/d517acf9b))
- **browser:** Keep task browser tabs live off screen ([3105a90dd](https://github.com/debuglebowski/slayzone/commit/3105a90dd))
- **superslay:** Confirm Acknowledge and Done ([d0f2780d0](https://github.com/debuglebowski/slayzone/commit/d0f2780d0))
- **task:** One "mark done" path; Done closes the tab everywhere ([93e741f54](https://github.com/debuglebowski/slayzone/commit/93e741f54))
- **snooze:** Read many more typed times, EN + SV ([e75143363](https://github.com/debuglebowski/slayzone/commit/e75143363))
- **superslay:** Grand "All slain" victory screen ([bab86a55c](https://github.com/debuglebowski/slayzone/commit/bab86a55c))
- **cli:** Snooze --until reads typed times like the dialog ([9ad83ed8d](https://github.com/debuglebowski/slayzone/commit/9ad83ed8d))
- **task:** One path each for Acknowledge, Blocked, Snooze, Archive ([27f4f50c1](https://github.com/debuglebowski/slayzone/commit/27f4f50c1))
- **task:** Clear names for task progress, size + turn time estimates ([72896b118](https://github.com/debuglebowski/slayzone/commit/72896b118))
- **snooze:** Read 3p, 9a, kl9, around 3, 3ish, 20 mn ([78907c00d](https://github.com/debuglebowski/slayzone/commit/78907c00d))
- **cli:** Add provider usage command ([7fd142c47](https://github.com/debuglebowski/slayzone/commit/7fd142c47))
- **integrations:** Issue closed remotely archives task fully ([281d75417](https://github.com/debuglebowski/slayzone/commit/281d75417))
- Dates and times follow the user's region ([9a590e09b](https://github.com/debuglebowski/slayzone/commit/9a590e09b))
- **mac:** One-time move to bundle id zone.slay.app (mover release) ([e816445fa](https://github.com/debuglebowski/slayzone/commit/e816445fa))
- **mac:** Hand the safeStorage keychain item to the new bundle id before the move ([d1eb33ef6](https://github.com/debuglebowski/slayzone/commit/d1eb33ef6))
- **tasks:** Unify board and SuperSlay undo ([582d23ba6](https://github.com/debuglebowski/slayzone/commit/582d23ba6))
- **task:** Unify agent and terminal tabs ([dc41a9d03](https://github.com/debuglebowski/slayzone/commit/dc41a9d03))

### 🔥 Performance

- **pr:** PR panel shows without waiting on gh chains ([b6448768e](https://github.com/debuglebowski/slayzone/commit/b6448768e))
- **superslay:** Keep next/prev pages mounted; a move only swaps which shows ([6c0d2894a](https://github.com/debuglebowski/slayzone/commit/6c0d2894a))
- **app:** Stable ref opener — task change no longer re-renders every tab ([f10e8a2b9](https://github.com/debuglebowski/slayzone/commit/f10e8a2b9))
- **app:** Hidden home board re-renders at idle on cross-project switch ([d59ffafc1](https://github.com/debuglebowski/slayzone/commit/d59ffafc1))
- **workflow:** Status lookups validate a column config once ([180a73abb](https://github.com/debuglebowski/slayzone/commit/180a73abb))
- **superslay:** A move re-renders and remounts less ([0933f327b](https://github.com/debuglebowski/slayzone/commit/0933f327b))
- **agent-turns:** Workspace snapshot reuses the user index stat cache ([0c8f70e56](https://github.com/debuglebowski/slayzone/commit/0c8f70e56))

### 🩹 Fixes

- **ci:** Api-compat compared HEAD with itself between releases ([adc2695e7](https://github.com/debuglebowski/slayzone/commit/adc2695e7))
- **chat:** Computer forgets its superseded copy of a moved chat ([40c865f6f](https://github.com/debuglebowski/slayzone/commit/40c865f6f))
- **computers:** A finished move makes the old computers forget the task sessions ([1ecbad962](https://github.com/debuglebowski/slayzone/commit/1ecbad962))
- **mobile:** Play speech at the audio context's sample rate ([32dfe3bdb](https://github.com/debuglebowski/slayzone/commit/32dfe3bdb))
- **chat:** Hide Activities summary when settings hide every item ([417b7dbd2](https://github.com/debuglebowski/slayzone/commit/417b7dbd2))
- **transport:** Reconnect hubs right after the host wakes ([3aac31d37](https://github.com/debuglebowski/slayzone/commit/3aac31d37))
- **agents:** Pause a chat agent that never ran a turn ([1f951977a](https://github.com/debuglebowski/slayzone/commit/1f951977a))
- **worktrees:** Link dialog names detached worktrees by folder ([f4387cf14](https://github.com/debuglebowski/slayzone/commit/f4387cf14))
- **browser:** Panel no longer stays blank after overlay + task switch ([2701e1fb1](https://github.com/debuglebowski/slayzone/commit/2701e1fb1))
- **computer:** CoW copy of ignored files, keep modes ([0c8018b43](https://github.com/debuglebowski/slayzone/commit/0c8018b43))
- **settings:** Keep project settings tabs on one line ([2533fe3e8](https://github.com/debuglebowski/slayzone/commit/2533fe3e8))
- **sidebar:** Questions badge counts questions, not tasks ([4b4872e8d](https://github.com/debuglebowski/slayzone/commit/4b4872e8d))
- **terminal:** Don't reclaim focus from a clicked artifact preview ([c7d26cabd](https://github.com/debuglebowski/slayzone/commit/c7d26cabd))
- **reviews:** Read PRs from every hub in the view, not the selected project's ([f8c618e48](https://github.com/debuglebowski/slayzone/commit/f8c618e48))
- **settings:** Widen settings to max-w-6xl ([82cf2cc2e](https://github.com/debuglebowski/slayzone/commit/82cf2cc2e))
- **views:** Drag and drop view panels like task panels ([380078f76](https://github.com/debuglebowski/slayzone/commit/380078f76))
- **task:** List other hubs' projects in the ⋮ Move to menu ([8fc821d26](https://github.com/debuglebowski/slayzone/commit/8fc821d26))
- **moves:** Moving a task to another hub's project by name ([ba56f9ad4](https://github.com/debuglebowski/slayzone/commit/ba56f9ad4))
- **pr:** One bad project or task never stops a PR sweep ([f17185e8b](https://github.com/debuglebowski/slayzone/commit/f17185e8b))
- **transport:** Remount HubScope subtree on hub change ([63ffdab9f](https://github.com/debuglebowski/slayzone/commit/63ffdab9f))
- **tabs:** Reopen last tab on launch, not just reload ([a413d80aa](https://github.com/debuglebowski/slayzone/commit/a413d80aa))
- **chat:** A fenced chat stops reopening in a loop ([be7685611](https://github.com/debuglebowski/slayzone/commit/be7685611))
- **db:** Task findings migrations after origin's 243 and 244 ([5e3b29824](https://github.com/debuglebowski/slayzone/commit/5e3b29824))
- **sidebar:** TimeAsBefore landed inside another doc comment ([5ee7a6581](https://github.com/debuglebowski/slayzone/commit/5ee7a6581))
- **computer:** Agent findings start git by absolute path ([df8eafd6f](https://github.com/debuglebowski/slayzone/commit/df8eafd6f))
- **transport:** Classify chat.hibernate and pty.pauseTask in SCOPE_POLICY ([4c953b806](https://github.com/debuglebowski/slayzone/commit/4c953b806))
- **chat:** Bump CHAT_TIMELINE_VERSION to 29 for the changed reducer ([d2c940d22](https://github.com/debuglebowski/slayzone/commit/d2c940d22))
- **history:** Older apps get only the event kinds they can draw; register 54 orphan tests ([96ad5e8d2](https://github.com/debuglebowski/slayzone/commit/96ad5e8d2))
- **computer:** One native-externals list for the bundle and its test fixtures ([13170950f](https://github.com/debuglebowski/slayzone/commit/13170950f))
- **e2e:** Start a private Xvfb when Linux has no display ([58b15355f](https://github.com/debuglebowski/slayzone/commit/58b15355f))
- **history:** History router test imports test-utils by package, has its vitest config ([d6e73d5e8](https://github.com/debuglebowski/slayzone/commit/d6e73d5e8))
- **e2e:** Keep the runner alive while the Xvfb teardown waits ([50958f773](https://github.com/debuglebowski/slayzone/commit/50958f773))
- **chat:** Show sub-agents resumed by SendMessage as running ([7940ecc05](https://github.com/debuglebowski/slayzone/commit/7940ecc05))
- **chat:** Keep scroll place when history reloads ([ddaac5f0d](https://github.com/debuglebowski/slayzone/commit/ddaac5f0d))
- **browser:** Tab list includes live tabs not stored yet ([3e0d3e315](https://github.com/debuglebowski/slayzone/commit/3e0d3e315))
- **task:** Reopened task tab loads its per-task queries fresh ([013d1a066](https://github.com/debuglebowski/slayzone/commit/013d1a066))
- **hub:** E2e boot seed keeps a saved viewState ([16bace69d](https://github.com/debuglebowski/slayzone/commit/16bace69d))
- **agent-turns:** A chat turn's preview no longer depends on the relay path ([601d14602](https://github.com/debuglebowski/slayzone/commit/601d14602))
- **superslay:** Layer backgrounds like a task tab ([27581617a](https://github.com/debuglebowski/slayzone/commit/27581617a))
- **superslay:** Task keys act on SuperSlay's page, not the tab under it ([000de0dd3](https://github.com/debuglebowski/slayzone/commit/000de0dd3))
- **app-shell:** Hidden-pane hydration loads the full row, so boot isn't held ~4s ([7c073f81b](https://github.com/debuglebowski/slayzone/commit/7c073f81b))
- **e2e:** Map the window on the run's private Xvfb ([#196](https://github.com/debuglebowski/slayzone/pull/196))
- **artifacts:** ⇧⌘X works with the sidebar focused ([11b91f908](https://github.com/debuglebowski/slayzone/commit/11b91f908))
- **spaces:** Even spacing for block settings sections ([6a0ada40c](https://github.com/debuglebowski/slayzone/commit/6a0ada40c))
- **spaces:** No rules between settings sections ([06d217702](https://github.com/debuglebowski/slayzone/commit/06d217702))
- **spaces:** Section titles stand out from setting labels ([9c93d4e1b](https://github.com/debuglebowski/slayzone/commit/9c93d4e1b))
- **agents:** Unread stop needs you; done tasks never in Needs you ([84543d843](https://github.com/debuglebowski/slayzone/commit/84543d843))
- **spaces:** Faint rules between settings sections ([8c0c678fa](https://github.com/debuglebowski/slayzone/commit/8c0c678fa))
- **superslay:** Remember open across restart ([4d800fbc3](https://github.com/debuglebowski/slayzone/commit/4d800fbc3))
- **push:** Summaries keep saying a blocker needs your input ([6e6cc74a8](https://github.com/debuglebowski/slayzone/commit/6e6cc74a8))
- **superslay:** Task alone fills the whole body ([ebe8cb61f](https://github.com/debuglebowski/slayzone/commit/ebe8cb61f))
- **superslay:** Snoozed task leaves the queue until it wakes ([6e7fec954](https://github.com/debuglebowski/slayzone/commit/6e7fec954))
- **superslay:** Snoozed is not slain; specs start the shells they acknowledge ([6ed7b2c32](https://github.com/debuglebowski/slayzone/commit/6ed7b2c32))
- **tabs:** No unread on the task on screen when its agent finishes ([c9868a1c4](https://github.com/debuglebowski/slayzone/commit/c9868a1c4))
- **task:** Bulk menu snoozes until a task; superslay Pick line misplaced ([1af303720](https://github.com/debuglebowski/slayzone/commit/1af303720))
- **superslay:** A picked task stays; one answered elsewhere moves on ([f542b328a](https://github.com/debuglebowski/slayzone/commit/f542b328a))
- **tasks:** Task right-click menu fits its longest item ([f9b7d9e11](https://github.com/debuglebowski/slayzone/commit/f9b7d9e11))
- **superslay:** Keys stay on SuperSlay, not the window under it ([a72c07b88](https://github.com/debuglebowski/slayzone/commit/a72c07b88))
- **chat:** Keys look up on-screen chat panels once, not per mounted panel ([4c10859ce](https://github.com/debuglebowski/slayzone/commit/4c10859ce))
- **tasks:** A write's answer in the board no longer sticks against the server ([d11100a3e](https://github.com/debuglebowski/slayzone/commit/d11100a3e))
- **keys:** ⇧Esc from a browser panel takes the keyboard back ([0553c99ba](https://github.com/debuglebowski/slayzone/commit/0553c99ba))
- **chat:** Chat agents get a reply status line and their own author ([a0814f31a](https://github.com/debuglebowski/slayzone/commit/a0814f31a))
- **superslay:** ⇧Esc from a browser panel in the task comes back ([f6e0d3387](https://github.com/debuglebowski/slayzone/commit/f6e0d3387))
- **mcp:** App tools inject requests without touching Express prototypes ([e6bd1c1bd](https://github.com/debuglebowski/slayzone/commit/e6bd1c1bd))
- **superslay:** Message to idle chat agent no longer stuck Pending ([78fd3ad7d](https://github.com/debuglebowski/slayzone/commit/78fd3ad7d))
- **superslay:** Undo takes back what the action counted ([cd282a487](https://github.com/debuglebowski/slayzone/commit/cd282a487))
- **task:** Drop unused WATCH_LABEL import (broke build) ([ace11aa10](https://github.com/debuglebowski/slayzone/commit/ace11aa10))
- **compat:** Gate SuperSlay history + agent waits on hub features ([1fe8ca05b](https://github.com/debuglebowski/slayzone/commit/1fe8ca05b))
- **paths:** Ask an offline task folder again until its computer answers ([88bba7817](https://github.com/debuglebowski/slayzone/commit/88bba7817))
- **hub:** Task CLI relay allows /api/task-moves ([50bc2340d](https://github.com/debuglebowski/slayzone/commit/50bc2340d))
- **paths:** Busy computer answers task folders; unanswered ≠ not connected ([fe0043c74](https://github.com/debuglebowski/slayzone/commit/fe0043c74))
- **compat:** Gate rest log + state on hub feature ([bfa000e01](https://github.com/debuglebowski/slayzone/commit/bfa000e01))
- **superslay:** Spotlight only narrows the task, no dimming ([881e4a3d0](https://github.com/debuglebowski/slayzone/commit/881e4a3d0))
- **hub-auth:** Connecting an AI app always takes a fresh sign-in and consent ([b3f4ab2a0](https://github.com/debuglebowski/slayzone/commit/b3f4ab2a0))
- **api:** Shared-project members reach only what their role allows over REST ([7e45028ee](https://github.com/debuglebowski/slayzone/commit/7e45028ee))
- **mcp:** Harden the Claude app's tools ([9b15b92a8](https://github.com/debuglebowski/slayzone/commit/9b15b92a8))
- **chat:** Deleted worktree no longer reads as "Claude Code isn't installed" ([12d738b6e](https://github.com/debuglebowski/slayzone/commit/12d738b6e))
- **superslay:** Spotlight only narrows the task, no dimming ([24ce4db37](https://github.com/debuglebowski/slayzone/commit/24ce4db37))
- **db:** Fence superslay_events against erased tasks (v257) ([4f95d9606](https://github.com/debuglebowski/slayzone/commit/4f95d9606))
- **mcp:** The Claude app sees chat agents and names their real permission modes ([f02e69ed3](https://github.com/debuglebowski/slayzone/commit/f02e69ed3))
- **mcp:** Projects_list says its counts include finished tasks ([56dda846b](https://github.com/debuglebowski/slayzone/commit/56dda846b))
- **mcp:** Agents_start says started when the agent was paused ([edd28f442](https://github.com/debuglebowski/slayzone/commit/edd28f442))
- **artifacts:** ⇧⌘X toggles the focused panel's sidebar ([dc6cb164c](https://github.com/debuglebowski/slayzone/commit/dc6cb164c))
- **ui:** Dialog content never wider than the dialog ([a0be8f9a1](https://github.com/debuglebowski/slayzone/commit/a0be8f9a1))
- **agent:** Resize blackout only over terminal panes; chat reflows live ([33783a5e3](https://github.com/debuglebowski/slayzone/commit/33783a5e3))
- **api:** Classify SuperSlay history, rest + task paths in every policy ([5afdaa049](https://github.com/debuglebowski/slayzone/commit/5afdaa049))
- **computer:** Path jail reads file ids as bigints ([238c9ebe3](https://github.com/debuglebowski/slayzone/commit/238c9ebe3))
- **app:** @slayzone/refs is a devDependency (renderer-bundled) ([261862af1](https://github.com/debuglebowski/slayzone/commit/261862af1))
- **browser:** Passkeys in the browser panel ([699086322](https://github.com/debuglebowski/slayzone/commit/699086322))
- **superslay:** Every show puts the agent at its latest message ([755a93b64](https://github.com/debuglebowski/slayzone/commit/755a93b64))
- **superslay:** Keys lost to hover cards, Agent panel, browser views ([20da23809](https://github.com/debuglebowski/slayzone/commit/20da23809))
- **superslay:** Shift+Esc only exits task mode, never enters ([63ccef308](https://github.com/debuglebowski/slayzone/commit/63ccef308))
- **superslay:** Spotlight kept across launches — no writes/render on defaults before settings load ([394efbc42](https://github.com/debuglebowski/slayzone/commit/394efbc42))
- **mac:** Releases keep bundle id com.slayzone.app ([d030e75d2](https://github.com/debuglebowski/slayzone/commit/d030e75d2))
- **superslay:** Undo restores what Done changed; one dialog with subtasks ([0c9ca9f38](https://github.com/debuglebowski/slayzone/commit/0c9ca9f38))
- **chat:** Worktree link no longer kills running agent work ([fe41df44a](https://github.com/debuglebowski/slayzone/commit/fe41df44a))
- **snooze:** No wrong guesses for soon, fri-9, next next week, seconds ([739c82e4e](https://github.com/debuglebowski/slayzone/commit/739c82e4e))
- **task:** Keep button same size as title chips (22px, 11px text) ([d567c8f28](https://github.com/debuglebowski/slayzone/commit/d567c8f28))
- **task:** Keep button looks like title chips (pill, chip border, no fill) ([b918efd46](https://github.com/debuglebowski/slayzone/commit/b918efd46))
- **superslay:** Roomier confirm dialog; long titles clamp at 3 lines ([181c3889a](https://github.com/debuglebowski/slayzone/commit/181c3889a))
- **mac:** Start bundle move when quit is decided, not in will-quit ([18344961a](https://github.com/debuglebowski/slayzone/commit/18344961a))
- Web shell opens/closes task tabs; status automation via task update ([215e192d4](https://github.com/debuglebowski/slayzone/commit/215e192d4))
- **terminal:** Worktree link no longer kills running agent ([cc64be120](https://github.com/debuglebowski/slayzone/commit/cc64be120))
- **api:** Classify task.complete/acknowledge/setBlocked/snooze; done route maps frameTooLarge ([4912a3d09](https://github.com/debuglebowski/slayzone/commit/4912a3d09))
- **terminal:** Older hub → folder change restarts agent at once, as before ([17981e02b](https://github.com/debuglebowski/slayzone/commit/17981e02b))
- **task:** Gate shared tabs on hub support ([3531bcba4](https://github.com/debuglebowski/slayzone/commit/3531bcba4))
- **api:** Classify agent tab procedure scopes ([679dc7ab9](https://github.com/debuglebowski/slayzone/commit/679dc7ab9))
- **chat:** Preserve legacy session ownership ([aac6f345d](https://github.com/debuglebowski/slayzone/commit/aac6f345d))

### 💅 Refactors

- **reports:** Drop the waiting status; blocked covers it ([1185bbacb](https://github.com/debuglebowski/slayzone/commit/1185bbacb))
- **reviews:** One status word for the panel and the block ([468fd63aa](https://github.com/debuglebowski/slayzone/commit/468fd63aa))
- **task:** Snooze waits only for a time; waiting on tasks is blocking ([92c31206a](https://github.com/debuglebowski/slayzone/commit/92c31206a))

### 📖 Documentation

- **mobile:** OTA update needs pnpm run + --environment production ([1dbced9ec](https://github.com/debuglebowski/slayzone/commit/1dbced9ec))
- Gh on a computer, repo-level and account-level (gh.account) ([edd673cc0](https://github.com/debuglebowski/slayzone/commit/edd673cc0))
- Drop the Reporting section from CLAUDE.md while testing reports ([8685799f0](https://github.com/debuglebowski/slayzone/commit/8685799f0))
- **terminal:** Chat background work feeds the row marker, not an orbit ([a68a9601e](https://github.com/debuglebowski/slayzone/commit/a68a9601e))
- **cli:** Clearer task estimate instructions in slay init template ([ba1f8bf4c](https://github.com/debuglebowski/slayzone/commit/ba1f8bf4c))

### 🏡 Chore

- **nix:** Update sources to 0.46.0 ([16da938a7](https://github.com/debuglebowski/slayzone/commit/16da938a7))
- **mobile:** Bump iOS build number to 10 ([baa57d3c6](https://github.com/debuglebowski/slayzone/commit/baa57d3c6))
- **mobile:** Build 11; package.json scripts out of the fingerprint ([6ccc5ae0e](https://github.com/debuglebowski/slayzone/commit/6ccc5ae0e))
- **renovate:** Node majors follow Electron; RN community mods in Expo group ([ff9f72f68](https://github.com/debuglebowski/slayzone/commit/ff9f72f68))
- **license:** Relicense to Apache-2.0 ([84d93e3b7](https://github.com/debuglebowski/slayzone/commit/84d93e3b7))
- **api:** Acknowledge the refs procedures, gated on the 'refs' hub feature ([9f39dbedb](https://github.com/debuglebowski/slayzone/commit/9f39dbedb))
- **skills:** Regenerate slay and slay-report skill copies from the registry ([a53553f95](https://github.com/debuglebowski/slayzone/commit/a53553f95))
- **test:** Register the unit suites the registry check found unlisted ([7c41e3625](https://github.com/debuglebowski/slayzone/commit/7c41e3625))
- Biome format; TaskWatchPicker ages via useNow (react-hooks/purity) ([b88c65bcb](https://github.com/debuglebowski/slayzone/commit/b88c65bcb))
- **mac:** Commit the passkeys provisioning profile ([cd739750a](https://github.com/debuglebowski/slayzone/commit/cd739750a))
- **skills:** Add commit-push-clean-done skill ([35dcd958f](https://github.com/debuglebowski/slayzone/commit/35dcd958f))

### ✅ Tests

- **migrations:** V0.46.0 persona ([f4740be14](https://github.com/debuglebowski/slayzone/commit/f4740be14))
- **settings:** Wait for react-query to deliver the write before asserting ([f4c78efbf](https://github.com/debuglebowski/slayzone/commit/f4c78efbf))
- **artifacts:** Dock size test survives a dock frame being replaced ([03574fd96](https://github.com/debuglebowski/slayzone/commit/03574fd96))
- **e2e:** Renumber task PR chip spec to 271 ([b85b7a7bd](https://github.com/debuglebowski/slayzone/commit/b85b7a7bd))
- **e2e:** E2E_SHOT_DIR screenshots of the PR board and the task PR chip ([303339bf6](https://github.com/debuglebowski/slayzone/commit/303339bf6))
- **e2e:** DesignShot fixture for E2E_SHOT_DIR screenshots ([dda361e00](https://github.com/debuglebowski/slayzone/commit/dda361e00))
- **e2e:** DesignShot waits for running animations ([4e26b24bd](https://github.com/debuglebowski/slayzone/commit/4e26b24bd))
- **mobile:** New tasks default to Backlog, past triage ([73c3a25b3](https://github.com/debuglebowski/slayzone/commit/73c3a25b3))
- **projects:** Stub scrollIntoView in ProjectSettingsPanel tests ([b22c74f72](https://github.com/debuglebowski/slayzone/commit/b22c74f72))
- **artifacts:** Follow linked artifacts and the ⇧⌘X sidebar binding ([2669785ba](https://github.com/debuglebowski/slayzone/commit/2669785ba))
- **hooks:** Stand in for task's findingsRouter in hook roundtrip mocks ([99d64b98c](https://github.com/debuglebowski/slayzone/commit/99d64b98c))
- **cli:** Follow Close removing built-in panels and the report error text ([962f34527](https://github.com/debuglebowski/slayzone/commit/962f34527))
- **ui:** Cross-scope conflict check uses a task-only key ([9eab16da6](https://github.com/debuglebowski/slayzone/commit/9eab16da6))
- **e2e:** Bound spec 28 card click so retry recovers ([7cb9179b8](https://github.com/debuglebowski/slayzone/commit/7cb9179b8))
- **e2e:** Follow the board hiding the triage (Inbox) column ([7b8cfd6f8](https://github.com/debuglebowski/slayzone/commit/7b8cfd6f8))
- **e2e:** Sidebar spaces turn views on for their Views blocks ([8f2a27036](https://github.com/debuglebowski/slayzone/commit/8f2a27036))
- **e2e:** Run apps with the view switch animation off ([8a4f969a2](https://github.com/debuglebowski/slayzone/commit/8a4f969a2))
- **e2e:** Drop 238's "Add as a tab to" menu test ([f8cb848c2](https://github.com/debuglebowski/slayzone/commit/f8cb848c2))
- **e2e:** 215 clicks the Computer field's Retry / Cancel ([d15db64cf](https://github.com/debuglebowski/slayzone/commit/d15db64cf))
- **e2e:** 215 reads "Copying files" in the Computer field ([f2d676321](https://github.com/debuglebowski/slayzone/commit/f2d676321))
- **e2e:** 113 web shell uses the spaces sidebar's footer ([b48b581e7](https://github.com/debuglebowski/slayzone/commit/b48b581e7))
- **e2e:** 233 opens the assign board through the tab store ([e8cc8df63](https://github.com/debuglebowski/slayzone/commit/e8cc8df63))
- **e2e:** 269 reads the shell's buffer, not the xterm's DOM text ([3530fc54c](https://github.com/debuglebowski/slayzone/commit/3530fc54c))
- **e2e:** 112 reads saved tabs that are not written yet as none ([514ecc156](https://github.com/debuglebowski/slayzone/commit/514ecc156))
- **e2e:** 72 rebinds Editor to a free key (⇧⌘P) ([87cb9cd35](https://github.com/debuglebowski/slayzone/commit/87cb9cd35))
- **e2e:** 110 clicks the task's own terminal ([a1eadb1ac](https://github.com/debuglebowski/slayzone/commit/a1eadb1ac))
- **task:** Sidebar test stubs the Mentioned in card like its sibling cards ([2a4f93f06](https://github.com/debuglebowski/slayzone/commit/2a4f93f06))
- **sidebar:** Register the tree-view task-lists test in the unit suite ([2359bbc7f](https://github.com/debuglebowski/slayzone/commit/2359bbc7f))
- **e2e:** 96 footer drag order includes the SuperSlay pin ([f787c8609](https://github.com/debuglebowski/slayzone/commit/f787c8609))
- **e2e:** 116 boot budget bar scales with host load ([0141067fb](https://github.com/debuglebowski/slayzone/commit/0141067fb))
- **e2e:** 165 waits for the saved anchor and the settled restore ([d06ce444a](https://github.com/debuglebowski/slayzone/commit/d06ce444a))
- **e2e:** Chat disclosures are clicked until they read expanded ([c546b9834](https://github.com/debuglebowski/slayzone/commit/c546b9834))
- **e2e:** SwitchAgent returns once the agent menu is gone ([d82973942](https://github.com/debuglebowski/slayzone/commit/d82973942))
- **e2e:** 115 hubs bind an OS-assigned port ([8062c760a](https://github.com/debuglebowski/slayzone/commit/8062c760a))
- **e2e:** 139 waits for the chat's rows after a reload, not just the scroller ([ce2fc3c53](https://github.com/debuglebowski/slayzone/commit/ce2fc3c53))
- **e2e:** 276 presses Esc with focus outside the terminal ([ee2607c7b](https://github.com/debuglebowski/slayzone/commit/ee2607c7b))
- **e2e:** 215 chat scroll reads its own chat, after the hub saved it ([124b297ff](https://github.com/debuglebowski/slayzone/commit/124b297ff))
- Acknowledge and agent-group coverage across unit and e2e ([dbf0c737d](https://github.com/debuglebowski/slayzone/commit/dbf0c737d))
- **chat:** A pending prompt keeps a chat task in Needs you ([2e9fe03fd](https://github.com/debuglebowski/slayzone/commit/2e9fe03fd))
- **e2e:** Snoozed task leaves Needs you and Unread; the hub wakes it back ([2a33d0707](https://github.com/debuglebowski/slayzone/commit/2a33d0707))
- **e2e:** A claude chat turn the agent starts by itself clears Acknowledge ([5702e0e9e](https://github.com/debuglebowski/slayzone/commit/5702e0e9e))
- **superslay:** E2e for panel move/resize, Agent panel, 1-9 answer keys ([3409c84c1](https://github.com/debuglebowski/slayzone/commit/3409c84c1))
- **superslay:** Cover moving on, session end, replies, solo layout ([7e4fcaea5](https://github.com/debuglebowski/slayzone/commit/7e4fcaea5))
- **superslay:** Seed waiting tasks unacknowledged; 278 waits for menu close ([a664576f5](https://github.com/debuglebowski/slayzone/commit/a664576f5))
- **superslay:** O/⌘O, Timeline Answer, snooze lapsing on its own ([9e3f7538f](https://github.com/debuglebowski/slayzone/commit/9e3f7538f))
- **superslay:** 276 flags its tasks off-screen (active tab clears unread) ([7a30a3e11](https://github.com/debuglebowski/slayzone/commit/7a30a3e11))
- **superslay:** 276 settled ignores the corner's own animations ([5077bf0f6](https://github.com/debuglebowski/slayzone/commit/5077bf0f6))
- **e2e:** Acknowledge spec turns on the SuperSlay lab its ⚡ badge needs ([ea8529fbb](https://github.com/debuglebowski/slayzone/commit/ea8529fbb))
- **spaces:** 265 picks the Views block style from its select ([ad249c3be](https://github.com/debuglebowski/slayzone/commit/ad249c3be))
- **terminal:** E2e for typing after an artifact's Copy button click ([cdf610cde](https://github.com/debuglebowski/slayzone/commit/cdf610cde))
- **superslay:** Undo of Snooze, Blocked, Done with subtasks, changed since ([e99b85ea7](https://github.com/debuglebowski/slayzone/commit/e99b85ea7))
- **attention:** A user turn ending clears acknowledged ([7abbe65c7](https://github.com/debuglebowski/slayzone/commit/7abbe65c7))
- Fix stale mocks + fixtures, register 31 unregistered test files ([45cf2db4c](https://github.com/debuglebowski/slayzone/commit/45cf2db4c))
- **agent-hooks:** Notify.sh output test tolerates EPIPE on stdin ([9411e95ec](https://github.com/debuglebowski/slayzone/commit/9411e95ec))
- **computer:** Native dispatch proofs get one 45s hang budget ([1ec8fdc37](https://github.com/debuglebowski/slayzone/commit/1ec8fdc37))
- Register keysAbove.test.ts in run-all ([cc3945b06](https://github.com/debuglebowski/slayzone/commit/cc3945b06))
- Drop deleted snooze-condition test from run-all; Windows flush test 30s ([27afd73eb](https://github.com/debuglebowski/slayzone/commit/27afd73eb))
- Register 5 suites; sync skill copies; fix stale mocks + fixtures ([4ef49696f](https://github.com/debuglebowski/slayzone/commit/4ef49696f))

### 🎨 Styles

- Biome format v0.46.0 persona.json ([e54987772](https://github.com/debuglebowski/slayzone/commit/e54987772))
- Biome format TaskComputerChip and renovate.json ([20a1a5bec](https://github.com/debuglebowski/slayzone/commit/20a1a5bec))
- **e2e:** Biome format virtual-display test ([55263f61b](https://github.com/debuglebowski/slayzone/commit/55263f61b))
- **app:** Biome format App.tsx ([f0d33990f](https://github.com/debuglebowski/slayzone/commit/f0d33990f))
- **task:** Gray tint on header Snooze button ([a947c6de1](https://github.com/debuglebowski/slayzone/commit/a947c6de1))
- **superslay:** Message window heavier shadow, 48px bottom gap ([213caaf05](https://github.com/debuglebowski/slayzone/commit/213caaf05))
- **superslay:** Message window 96px bottom gap ([86f9f4a86](https://github.com/debuglebowski/slayzone/commit/86f9f4a86))
- **superslay:** Message window 160px bottom gap ([d911a7d38](https://github.com/debuglebowski/slayzone/commit/d911a7d38))

### ❤️ Contributors

- Debuglebowski
- Ubuntu
- Kalle

## v0.46.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.45.0...v0.46.0)

### 🚀 Enhancements

- **e2e:** Load-gated shard pool for test:e2e ([2bdcdc4c9](https://github.com/debuglebowski/slayzone/commit/2bdcdc4c9))
- **board:** Show assignees on cards, filter by assignee, "Assigned to me" ([b4f68f7a6](https://github.com/debuglebowski/slayzone/commit/b4f68f7a6))
- **tasks:** Assign a hub user when creating a task ([6e765ff06](https://github.com/debuglebowski/slayzone/commit/6e765ff06))
- **artifacts:** Open first artifact when panel opens with none chosen ([71f9d66a4](https://github.com/debuglebowski/slayzone/commit/71f9d66a4))
- **history:** Record who a task is assigned to ([983b2a445](https://github.com/debuglebowski/slayzone/commit/983b2a445))
- **sharing:** Being assigned opens a task to its assignee ([305b3daf8](https://github.com/debuglebowski/slayzone/commit/305b3daf8))
- **mobile:** Assignee filter and badges on the board ([040828c39](https://github.com/debuglebowski/slayzone/commit/040828c39))
- **mobile:** Push notifications from every signed-in hub ([901deea43](https://github.com/debuglebowski/slayzone/commit/901deea43))
- **mobile:** Over-the-air updates via EAS Update ([c715a7bfe](https://github.com/debuglebowski/slayzone/commit/c715a7bfe))
- **push:** Summary style, clear on read, redaction switch ([3a2e98b3c](https://github.com/debuglebowski/slayzone/commit/3a2e98b3c))
- **mobile:** Notification settings, summary style, tray in step with hubs ([a56d12cde](https://github.com/debuglebowski/slayzone/commit/a56d12cde))
- **sidebar:** Mark tasks as local or remote computer ([600904868](https://github.com/debuglebowski/slayzone/commit/600904868))
- **sidebar:** Tree sidebar header + bottom toolbar from the layout redesign ([f9ec109e0](https://github.com/debuglebowski/slayzone/commit/f9ec109e0))
- **task:** Computer chip in the task title row ([b6643d60f](https://github.com/debuglebowski/slayzone/commit/b6643d60f))
- **tabs-state:** Lens model for the tree sidebar ([b85022b39](https://github.com/debuglebowski/slayzone/commit/b85022b39))
- **shortcuts:** Switch sidebar lenses with ⌃1–9 ([0b2b7ee6d](https://github.com/debuglebowski/slayzone/commit/0b2b7ee6d))
- **sidebar:** Lenses — lens menu, editor, settings page, new sidebar modes ([8f6d9e53c](https://github.com/debuglebowski/slayzone/commit/8f6d9e53c))
- **task-contracts:** Panel layout model, ops and legacy adapters ([10c1d5f47](https://github.com/debuglebowski/slayzone/commit/10c1d5f47))
- **task:** Panel_layout columns and hub dual-write ([af5b0111c](https://github.com/debuglebowski/slayzone/commit/af5b0111c))
- **task:** Task panels render through the layout model ([3ed6f94e5](https://github.com/debuglebowski/slayzone/commit/3ed6f94e5))
- **task-contracts:** Layout ops for group moves, tab hide/close and rename ([0e5285358](https://github.com/debuglebowski/slayzone/commit/0e5285358))
- **task:** Tab strips, panel drag and drop and vertical slots ([513d369dc](https://github.com/debuglebowski/slayzone/commit/513d369dc))
- **task-contracts:** Panel instances — target resolution, terminal group claims, instance state, browser byPanel ([b9be324f0](https://github.com/debuglebowski/slayzone/commit/b9be324f0))
- **task-browser:** Several browser panels per task share the relay ([c119efaa1](https://github.com/debuglebowski/slayzone/commit/c119efaa1))
- **task-terminals:** Terminal containers show a filtered set of groups ([e260e8610](https://github.com/debuglebowski/slayzone/commit/e260e8610))
- **task:** Multiple panel instances of every kind ([0eebdfd0b](https://github.com/debuglebowski/slayzone/commit/0eebdfd0b))
- **task-contracts:** MoveColumn layout op ([7abc6f50c](https://github.com/debuglebowski/slayzone/commit/7abc6f50c))
- **task:** Title row — group toggles, ⋯ New panel menu, Layout button ([d2081e8fb](https://github.com/debuglebowski/slayzone/commit/d2081e8fb))
- **task-contracts:** Layout definitions — switch, park, dirty, task_layouts ([f6e8a835b](https://github.com/debuglebowski/slayzone/commit/f6e8a835b))
- **shortcuts:** Switch task layouts with ⌃⌥1–9 ([c0ae13c9a](https://github.com/debuglebowski/slayzone/commit/c0ae13c9a))
- **task:** Layout definitions — switch, save, Manage layouts, editor ([a6ddfa8db](https://github.com/debuglebowski/slayzone/commit/a6ddfa8db))
- **task-contracts:** Web page, artifact and one-per-task panel kinds ([a5a9406b0](https://github.com/debuglebowski/slayzone/commit/a5a9406b0))
- **task-terminals:** Restart a terminal group's agent in another mode ([7790d668b](https://github.com/debuglebowski/slayzone/commit/7790d668b))
- **task-artifacts:** Pinned artifact viewer and Open in its own panel ([590ead258](https://github.com/debuglebowski/slayzone/commit/590ead258))
- **task:** Web page, artifact and split settings panels; agent provider per panel ([55bc0af14](https://github.com/debuglebowski/slayzone/commit/55bc0af14))
- **task-contracts:** Layout changes from outside the task view ([c4c878300](https://github.com/debuglebowski/slayzone/commit/c4c878300))
- **task:** The agent can change the layout — REST routes, undo toast ([ae8dd5fc8](https://github.com/debuglebowski/slayzone/commit/ae8dd5fc8))
- **cli:** Slay panels layout show|apply|open|hide|close ([326c658a6](https://github.com/debuglebowski/slayzone/commit/326c658a6))
- **task:** On Classic, opening a hidden panel shows it ([6b4addd4c](https://github.com/debuglebowski/slayzone/commit/6b4addd4c))
- **theme:** Slay = the prototype palette; 10px base radius ([55a86eba0](https://github.com/debuglebowski/slayzone/commit/55a86eba0))
- **task:** Drag a panel by its header ([ffd177fd4](https://github.com/debuglebowski/slayzone/commit/ffd177fd4))
- **task-artifacts:** Fill — an artifact takes over its panel ([05706f473](https://github.com/debuglebowski/slayzone/commit/05706f473))
- **task-artifacts:** Display zoom as a tab on the artifact's bottom edge ([f0883dec4](https://github.com/debuglebowski/slayzone/commit/f0883dec4))
- **task:** Panels animate into a new arrangement, like the prototype ([047724dbc](https://github.com/debuglebowski/slayzone/commit/047724dbc))
- **task:** One ⋮ task menu; layout switch asks about leftover panels ([ff52a07dd](https://github.com/debuglebowski/slayzone/commit/ff52a07dd))
- **theme:** Slay's sidebar is the panel colour; base a shade darker ([68465fdbb](https://github.com/debuglebowski/slayzone/commit/68465fdbb))
- **sidebar:** Tinted project cards, aligned with folder names ([ad2c9e621](https://github.com/debuglebowski/slayzone/commit/ad2c9e621))
- **app:** The main area meets the sidebar in a clean cut ([4845842a7](https://github.com/debuglebowski/slayzone/commit/4845842a7))
- **sidebar:** Project cards inset, edged in their header's colour ([33d0e81f8](https://github.com/debuglebowski/slayzone/commit/33d0e81f8))
- **task:** No accent border on the focused panel ([a915fe3f8](https://github.com/debuglebowski/slayzone/commit/a915fe3f8))
- **task:** Computer selector beside the panel tabs; 36px title row ([6e9195356](https://github.com/debuglebowski/slayzone/commit/6e9195356))
- **app:** Detached task window meets its edges ([a3ebb3651](https://github.com/debuglebowski/slayzone/commit/a3ebb3651))
- **theme:** Light Slay follows the dark theme's rules ([2d561188e](https://github.com/debuglebowski/slayzone/commit/2d561188e))
- **git:** Each Git panel picks its own tabs ([bb86591b9](https://github.com/debuglebowski/slayzone/commit/bb86591b9))
- **task:** Settings panels pick their own cards; Add panel submenus ([8d62b7f3c](https://github.com/debuglebowski/slayzone/commit/8d62b7f3c))
- **task:** Group tabs as pills in the panel; split groups like terminals ([337108e6f](https://github.com/debuglebowski/slayzone/commit/337108e6f))
- **task:** Compact one-row title header; save-as-task split button ([a46523e46](https://github.com/debuglebowski/slayzone/commit/a46523e46))
- **task:** Naming a temporary task keeps it; Keep button; title polish ([08892c44b](https://github.com/debuglebowski/slayzone/commit/08892c44b))
- **layout:** Panel ⋯ menu, terminal/agent quick menus (wip) ([b9594239f](https://github.com/debuglebowski/slayzone/commit/b9594239f))
- **task:** Computer chip menu groups project default vs computers ([37644afe3](https://github.com/debuglebowski/slayzone/commit/37644afe3))
- **sidebar:** Solid laptop/cloud computer icons ([37380fe58](https://github.com/debuglebowski/slayzone/commit/37380fe58))
- **terminal:** One ⊞ session menu, Split/Tab per kind ([125e1300e](https://github.com/debuglebowski/slayzone/commit/125e1300e))
- Spaces, views, events, orchestrators ([3873f9d3d](https://github.com/debuglebowski/slayzone/commit/3873f9d3d))
- **layout:** Per-panel toggle menus with a Settings modal ([6d57c8aa5](https://github.com/debuglebowski/slayzone/commit/6d57c8aa5))
- **sidebar:** Space switcher as a full-width segmented bar; tree scroll shade ([28bf5c9b4](https://github.com/debuglebowski/slayzone/commit/28bf5c9b4))
- **sidebar:** Hide closed temporary tasks by default ([7cbe458da](https://github.com/debuglebowski/slayzone/commit/7cbe458da))
- **voice:** Download and manage the voice models from the app ([8e5f4ac88](https://github.com/debuglebowski/slayzone/commit/8e5f4ac88))
- **spaces:** Experimental switch, off by default; studio overhaul ([cd81e7388](https://github.com/debuglebowski/slayzone/commit/cd81e7388))
- **task:** Task actions in the task page's ⋮ menu ([731407686](https://github.com/debuglebowski/slayzone/commit/731407686))
- **mobile:** Sherpa-onnx voice engine module for iOS ([e5e29f1ba](https://github.com/debuglebowski/slayzone/commit/e5e29f1ba))
- **mobile:** Conversation mode and voice model manager on the phone ([a29d23f4a](https://github.com/debuglebowski/slayzone/commit/a29d23f4a))
- **views:** Project view shows its board with Editor, Git, Processes, Automations tabs ([79c682a71](https://github.com/debuglebowski/slayzone/commit/79c682a71))
- **views:** Reset every project dashboard to the project preset once ([e4ed5ee4e](https://github.com/debuglebowski/slayzone/commit/e4ed5ee4e))
- **chat:** Show agent-created artifacts inline in chat ([8326c2010](https://github.com/debuglebowski/slayzone/commit/8326c2010))
- **nav:** Back/forward navigation history ([7c282a2d0](https://github.com/debuglebowski/slayzone/commit/7c282a2d0))
- **sidebar:** Nav chevrons right of header, usage meter in footer ([2caa6434e](https://github.com/debuglebowski/slayzone/commit/2caa6434e))
- **chat:** Inline artifact options — auto-open flag, setting, live HTML ([5a8f526b9](https://github.com/debuglebowski/slayzone/commit/5a8f526b9))
- **chat:** Artifacts toggle in turn footer, beside Activities ([ac37dbe2b](https://github.com/debuglebowski/slayzone/commit/ac37dbe2b))
- **nav:** Back/forward on ⌘←/→, browser-style ([ef292ad5b](https://github.com/debuglebowski/slayzone/commit/ef292ad5b))
- **chat:** Artifact card controls — expand, open, new panel, dismiss ([a5e22f6f3](https://github.com/debuglebowski/slayzone/commit/a5e22f6f3))
- **chat:** Artifact card minimizes instead of dismissing ([8c5393d34](https://github.com/debuglebowski/slayzone/commit/8c5393d34))
- **sidebar:** Pin More items to footer; drop Show all projects ([0bdebc2d0](https://github.com/debuglebowski/slayzone/commit/0bdebc2d0))
- **chat:** Artifacts toggle always shown; setting opens it automatically ([220a4571c](https://github.com/debuglebowski/slayzone/commit/220a4571c))
- **chat:** Split artifact settings — expand in chat vs open in panel ([d399ff773](https://github.com/debuglebowski/slayzone/commit/d399ff773))
- **sidebar:** Space switcher right-click menu ([cf30fe74e](https://github.com/debuglebowski/slayzone/commit/cf30fe74e))
- **artifacts:** Tooltips on chat artifact card controls ([a8d2967bf](https://github.com/debuglebowski/slayzone/commit/a8d2967bf))
- **artifacts:** HTML in chat is always the live page, no thumbnail ([7efbdaa0f](https://github.com/debuglebowski/slayzone/commit/7efbdaa0f))
- **artifacts:** Artifact-panel icon for chat card's open action ([f4e85704b](https://github.com/debuglebowski/slayzone/commit/f4e85704b))
- **appearance:** View switch animation setting (slide/settle/crossfade) ([e1e76e76e](https://github.com/debuglebowski/slayzone/commit/e1e76e76e))
- **artifacts:** Drop "Artifact" label from chat card header ([106900a26](https://github.com/debuglebowski/slayzone/commit/106900a26))
- **appearance:** View switch slides by tab order; crossfade default ([bbd4bcb9c](https://github.com/debuglebowski/slayzone/commit/bbd4bcb9c))
- **artifacts:** PanelRight / PictureInPicture2 icons on chat card ([22af77adf](https://github.com/debuglebowski/slayzone/commit/22af77adf))
- **views:** Project dashboard like Home — title-row toggles, ⋮ menu, lone board ([5d6fbf589](https://github.com/debuglebowski/slayzone/commit/5d6fbf589))
- **views:** Slimmer project dashboard title row ([88dc9a5d4](https://github.com/debuglebowski/slayzone/commit/88dc9a5d4))
- **views:** Lone board columns on panel surface, taller title row ([ace487861](https://github.com/debuglebowski/slayzone/commit/ace487861))
- **sidebar:** Footer pins — dnd reorder, default pins, adaptive labels, scroll ([c8586ac73](https://github.com/debuglebowski/slayzone/commit/c8586ac73))
- **views:** Project panel shortcuts on dashboard (⌘E/⌘G/⌘P/⌘Y) ([8e3e90970](https://github.com/debuglebowski/slayzone/commit/8e3e90970))
- **sidebar:** Dnd reorder space switcher; fix dragging New pin ([3a4c1758c](https://github.com/debuglebowski/slayzone/commit/3a4c1758c))
- **views:** Dashboard git tabs, editor search, search opens files in view editor ([bf49b78ad](https://github.com/debuglebowski/slayzone/commit/bf49b78ad))
- **chat:** Always show message times on hover ([43a5a61e8](https://github.com/debuglebowski/slayzone/commit/43a5a61e8))
- **views:** Project dashboard on the project (shared), not a view ([43346c950](https://github.com/debuglebowski/slayzone/commit/43346c950))
- **inbox:** All / Me / Answered tabs, grouped rows, empty states ([48bbaa767](https://github.com/debuglebowski/slayzone/commit/48bbaa767))
- **views:** Several projects and task filters per view ([b2b728999](https://github.com/debuglebowski/slayzone/commit/b2b728999))
- **sidebar:** Views block card frame, Edit button, drag to reorder ([da4fd2af5](https://github.com/debuglebowski/slayzone/commit/da4fd2af5))
- **sidebar:** View badge always shown (0 too), far right past ⋯ ([b2d888464](https://github.com/debuglebowski/slayzone/commit/b2d888464))
- **chat:** Show the answer's hover time beside its footer cards ([4e40bc267](https://github.com/debuglebowski/slayzone/commit/4e40bc267))
- **settings:** Settings › Views page; view pickers up to 80vh ([54699fabf](https://github.com/debuglebowski/slayzone/commit/54699fabf))
- **inbox:** Richer empty state, one message in pane, slots in list ([c8754f435](https://github.com/debuglebowski/slayzone/commit/c8754f435))
- **sidebar:** Show all projects back in More; project-only tree entries ([5edec78dd](https://github.com/debuglebowski/slayzone/commit/5edec78dd))
- **views:** Use views switch (off by default); Tabs style for Views block ([e6de6b08f](https://github.com/debuglebowski/slayzone/commit/e6de6b08f))
- **chat:** Message actions under messages, Claude-style ([031ac7b68](https://github.com/debuglebowski/slayzone/commit/031ac7b68))
- **chat:** Artifact cards fill column, 40px inset all sides ([6b8363221](https://github.com/debuglebowski/slayzone/commit/6b8363221))
- **sidebar:** CirclePlus icon for New button ([35ae05d82](https://github.com/debuglebowski/slayzone/commit/35ae05d82))

### 🔥 Performance

- **app:** Skip layout of hidden tabs (content-visibility) ([695ea3553](https://github.com/debuglebowski/slayzone/commit/695ea3553))

### 🩹 Fixes

- **task-moves:** Usage records already on the target no longer fail a move ([#187](https://github.com/debuglebowski/slayzone/pull/187))
- **sharing:** Assignee must be one of the project's people ([1bef2220b](https://github.com/debuglebowski/slayzone/commit/1bef2220b))
- **hub:** Board columns form no longer leaks other users' tasks ([0de8ffa3b](https://github.com/debuglebowski/slayzone/commit/0de8ffa3b))
- **diagnostics:** Web sessions skip diagnostics calls the hub refuses ([99fa2495c](https://github.com/debuglebowski/slayzone/commit/99fa2495c))
- **voice:** Silence fallback never sends short fragments ([d18b86547](https://github.com/debuglebowski/slayzone/commit/d18b86547))
- **mobile:** Retry push registration when the app returns to the foreground ([682fba505](https://github.com/debuglebowski/slayzone/commit/682fba505))
- **settings:** Save appearance settings to the hub they are read from ([047b5f5e0](https://github.com/debuglebowski/slayzone/commit/047b5f5e0))
- **task:** Panel strip mounts at its content width ([275854b4c](https://github.com/debuglebowski/slayzone/commit/275854b4c))
- **task:** Panel drops land where the pointer is released ([f837fbdbf](https://github.com/debuglebowski/slayzone/commit/f837fbdbf))
- **task:** Panels survive moves between groups ([be8313279](https://github.com/debuglebowski/slayzone/commit/be8313279))
- **terminal:** A WebGL renderer that fails to activate falls back to the DOM renderer ([8822b2e60](https://github.com/debuglebowski/slayzone/commit/8822b2e60))
- React Compiler compiles CliSettingsTab, ArtifactsPanel, ToolbarOptionPopover ([30302f35f](https://github.com/debuglebowski/slayzone/commit/30302f35f))
- **task-artifacts:** Keep main's ArtifactToolbar after rebase ([368e915fc](https://github.com/debuglebowski/slayzone/commit/368e915fc))
- **task:** Gate task.onLayoutChanged behind the 'task-layout' hub feature ([b8bc30c3b](https://github.com/debuglebowski/slayzone/commit/b8bc30c3b))
- **task:** Rename LayoutDnd.tsx to LayoutDndProvider.tsx ([fb79fc05f](https://github.com/debuglebowski/slayzone/commit/fb79fc05f))
- **task:** Show failed task creates instead of swallowing them ([e65191863](https://github.com/debuglebowski/slayzone/commit/e65191863))
- **task:** Insert one value per column again ([8bdd613f1](https://github.com/debuglebowski/slayzone/commit/8bdd613f1))
- **task:** Detach in the ⋯ menu; menus keep their grid ([bc2e74dd6](https://github.com/debuglebowski/slayzone/commit/bc2e74dd6))
- **task-artifacts:** Device preview fills its screen at any app zoom ([52dc1fff4](https://github.com/debuglebowski/slayzone/commit/52dc1fff4))
- **sidebar:** Space-around toolbar icons ([e755d5ea1](https://github.com/debuglebowski/slayzone/commit/e755d5ea1))
- **ui:** Outside file drag closes open menus/popovers so drop reaches panel ([38ca97395](https://github.com/debuglebowski/slayzone/commit/38ca97395))
- **task-artifacts:** Fill is per panel, not per artifact ([e72df0d17](https://github.com/debuglebowski/slayzone/commit/e72df0d17))
- **browser:** Hand stolen focus back to top-level webContents, not a webview guest ([e713dec92](https://github.com/debuglebowski/slayzone/commit/e713dec92))
- **task:** Computer menu as wide as its widest choice ([3dbfb0d60](https://github.com/debuglebowski/slayzone/commit/3dbfb0d60))
- **task:** Panel glow fades over 1.6s like the prototype ([99b7aed51](https://github.com/debuglebowski/slayzone/commit/99b7aed51))
- **artifacts:** App shortcuts work while a document preview has focus ([40df6c5a6](https://github.com/debuglebowski/slayzone/commit/40df6c5a6))
- **task:** Hide computer chip unless more than one computer exists ([1336d3d55](https://github.com/debuglebowski/slayzone/commit/1336d3d55))
- **task:** Drag-to-split groups, header drops, side splits past hidden columns ([7a65e3014](https://github.com/debuglebowski/slayzone/commit/7a65e3014))
- **task:** Description edits no longer get lost ([afe575e6f](https://github.com/debuglebowski/slayzone/commit/afe575e6f))
- **artifacts:** Narrower actions menu, larger rows, no focus ring ([0750bbbc0](https://github.com/debuglebowski/slayzone/commit/0750bbbc0))
- **chat:** Show "Moving…" instead of open failure while task moves ([70f4de34c](https://github.com/debuglebowski/slayzone/commit/70f4de34c))
- **tabs:** Keep a moved task's tab open, open it on its new hub ([45e7e1e42](https://github.com/debuglebowski/slayzone/commit/45e7e1e42))
- **chat:** Show move progress instead of open failure while task moves ([97bb6b417](https://github.com/debuglebowski/slayzone/commit/97bb6b417))
- **sidebar:** Hide row pin icon inside Pinned group ([ea24649ae](https://github.com/debuglebowski/slayzone/commit/ea24649ae))
- **sidebar:** Tree shade meets the bottom switcher, edge to edge ([21ad0d65e](https://github.com/debuglebowski/slayzone/commit/21ad0d65e))
- **sidebar:** Tree shade as wide as the tree, not the sidebar ([36467252c](https://github.com/debuglebowski/slayzone/commit/36467252c))
- **sidebar:** Tree fades out at its bottom instead of a dark band ([ed570631d](https://github.com/debuglebowski/slayzone/commit/ed570631d))
- **lint:** Parse .ts files without JSX in the React Compiler check ([286397f0e](https://github.com/debuglebowski/slayzone/commit/286397f0e))
- **ui:** Tighten split-button chevron padding ([48279c8dd](https://github.com/debuglebowski/slayzone/commit/48279c8dd))
- **direct:** Send on dead data channel never throws ([5c5601341](https://github.com/debuglebowski/slayzone/commit/5c5601341))
- **chat:** Clear stale legacy-chat-migration faults ([01c8d0311](https://github.com/debuglebowski/slayzone/commit/01c8d0311))
- **artifacts:** Truncate long menu row labels ([ae303dd9b](https://github.com/debuglebowski/slayzone/commit/ae303dd9b))
- **artifacts:** No preview reload on tab show when file unchanged ([38098d268](https://github.com/debuglebowski/slayzone/commit/38098d268))
- **watch:** Per-directory tree watch on Linux ([a21b933c8](https://github.com/debuglebowski/slayzone/commit/a21b933c8))
- **watch:** Artifacts watcher via watchTree; guard recursive fs.watch ([9474be158](https://github.com/debuglebowski/slayzone/commit/9474be158))
- **chat:** Center artifact cards in turn footer ([e303e75a0](https://github.com/debuglebowski/slayzone/commit/e303e75a0))
- **terminal:** No write-failure toast for terminal reports or known outages ([411f41bbe](https://github.com/debuglebowski/slayzone/commit/411f41bbe))
- **chat:** Stop Codex resume-failed notice loop on unused threads ([d3f8fafbe](https://github.com/debuglebowski/slayzone/commit/d3f8fafbe))
- **usage:** Calmer, theme-token usage meter bars ([1e3e24b18](https://github.com/debuglebowski/slayzone/commit/1e3e24b18))
- **chat:** One stale legacy-migration fault failing to clear no longer stops the sweep ([0976ca6fb](https://github.com/debuglebowski/slayzone/commit/0976ca6fb))
- **sidebar:** Biome + eslint errors in spaces studio, toolbar label fit ([ce9b8a557](https://github.com/debuglebowski/slayzone/commit/ce9b8a557))

### 💅 Refactors

- **task:** Panel kind registry absorbs TaskPanels ([3135107a0](https://github.com/debuglebowski/slayzone/commit/3135107a0))
- **task:** TaskPageContext and PanelFrame for task panels ([307d2adc8](https://github.com/debuglebowski/slayzone/commit/307d2adc8))
- **task:** Task panels become kind components ([e5e2a350e](https://github.com/debuglebowski/slayzone/commit/e5e2a350e))
- **task:** Panel visibility reads go through the layout ([63ba6d923](https://github.com/debuglebowski/slayzone/commit/63ba6d923))
- **voice:** Share the engine session, VAD segmenter and model manifest ([a49da9dc7](https://github.com/debuglebowski/slayzone/commit/a49da9dc7))

### 📖 Documentation

- **plans:** Panel model design (columns of tab groups) ([185a9c6af](https://github.com/debuglebowski/slayzone/commit/185a9c6af))
- Panel model and lenses in the decision logs; layout redesign phases 1–4 done ([99f7675cc](https://github.com/debuglebowski/slayzone/commit/99f7675cc))
- **voice:** Model downloads, phone engine and shared session ([c3ee2ab4c](https://github.com/debuglebowski/slayzone/commit/c3ee2ab4c))

### 🏡 Chore

- **nix:** Update sources to 0.45.0 ([08e9094fd](https://github.com/debuglebowski/slayzone/commit/08e9094fd))
- **mobile:** Link EAS project, add eas.json ([b359819ce](https://github.com/debuglebowski/slayzone/commit/b359819ce))
- **mobile:** Bump iOS build number to 8 ([cacf5cce1](https://github.com/debuglebowski/slayzone/commit/cacf5cce1))
- **mobile:** Bump iOS build number to 9 ([537751bd6](https://github.com/debuglebowski/slayzone/commit/537751bd6))
- Drop a leftover e2e debug trial click; format instances.test ([8758a9f17](https://github.com/debuglebowski/slayzone/commit/8758a9f17))

### ✅ Tests

- **migrations:** V0.45.0 persona ([7a8f6e146](https://github.com/debuglebowski/slayzone/commit/7a8f6e146))
- **board:** Register the assignee filter suite ([b1ab4323d](https://github.com/debuglebowski/slayzone/commit/b1ab4323d))
- **e2e:** OpenTaskById waits for the task's own pane; menu fade race ([6b9a5ec16](https://github.com/debuglebowski/slayzone/commit/6b9a5ec16))
- **e2e:** Sidebar lenses — switch, edit and save, cross-project status ([116784b97](https://github.com/debuglebowski/slayzone/commit/116784b97))
- **e2e:** Layout slot resize, tab drag and drop, tab close and menu ([a087f6e10](https://github.com/debuglebowski/slayzone/commit/a087f6e10))
- **e2e:** Panels survive moves, two browsers, two Git panels ([4e4990422](https://github.com/debuglebowski/slayzone/commit/4e4990422))
- **e2e:** Title row group toggles, rename, ⋯ menu, Layout button ([9d86af74d](https://github.com/debuglebowski/slayzone/commit/9d86af74d))
- **e2e:** Layout switch/save/revert with a parked terminal, Manage layouts, editor ([d7ae04e93](https://github.com/debuglebowski/slayzone/commit/d7ae04e93))
- **e2e:** Web page, artifact, split settings panels and agent provider per panel ([df5053a25](https://github.com/debuglebowski/slayzone/commit/df5053a25))
- **e2e:** Agent layout changes with undo, refused when locked ([85cd99e90](https://github.com/debuglebowski/slayzone/commit/85cd99e90))
- **e2e:** 33 finds the Git toggle by role inside its own task pane ([2f37f3405](https://github.com/debuglebowski/slayzone/commit/2f37f3405))
- **e2e:** Fix layout specs 236/239 on macOS; retired menu.testEmit throws ([eff6cbd09](https://github.com/debuglebowski/slayzone/commit/eff6cbd09))
- Fix 3 CI failures on main ([92b7a8251](https://github.com/debuglebowski/slayzone/commit/92b7a8251))
- Register 13 unregistered suites, drop stale v230 entry, fix jobs race ([949fddebf](https://github.com/debuglebowski/slayzone/commit/949fddebf))

### 🎨 Styles

- **chat:** 2px artifact card border ([15fef20ab](https://github.com/debuglebowski/slayzone/commit/15fef20ab))
- Biome format 8 files that slipped past lint:format ([6cdbaea56](https://github.com/debuglebowski/slayzone/commit/6cdbaea56))

### ❤️ Contributors

- Debuglebowski
- Ubuntu

## v0.45.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.44.0...v0.45.0)

### 🚀 Enhancements

- **platform:** Client host contract, storage host, shortcut normalize + hub adoption ([22e2c6747](https://github.com/debuglebowski/slayzone/commit/22e2c6747))
- **client-host:** Theme, labs, shortcuts and menu events stay on the device ([dab16fa50](https://github.com/debuglebowski/slayzone/commit/dab16fa50))
- **integrations:** Hub credential cipher + credentials key ([49d4cabe4](https://github.com/debuglebowski/slayzone/commit/49d4cabe4))
- **integrations:** Hub encrypts tokens with its own key, migrates old rows ([b8eb833ad](https://github.com/debuglebowski/slayzone/commit/b8eb833ad))
- **backup:** Restore is staged, hub restarts itself (exit 75) ([9e094d6f5](https://github.com/debuglebowski/slayzone/commit/9e094d6f5))
- **backup:** Gate restart-restore UI on hub feature; ack api-compat ([c5356bee1](https://github.com/debuglebowski/slayzone/commit/c5356bee1))
- **integrations:** Reconnect badge says why a credential can't be read ([434f79f22](https://github.com/debuglebowski/slayzone/commit/434f79f22))
- **backup:** Refused restore stays in Needs attention until dismissed ([f6edde21b](https://github.com/debuglebowski/slayzone/commit/f6edde21b))
- **transport:** Every client reloads when a restore replaced hub data ([c980c3c7e](https://github.com/debuglebowski/slayzone/commit/c980c3c7e))
- **mobile:** Desktop's activity grouping and display options in chat ([6b2d40636](https://github.com/debuglebowski/slayzone/commit/6b2d40636))
- **computers:** Visible rename action; fix stale "Connections" wording ([fd41e2c33](https://github.com/debuglebowski/slayzone/commit/fd41e2c33))
- **board:** Record why a whole board was reloaded ([0a7cc4012](https://github.com/debuglebowski/slayzone/commit/0a7cc4012))
- **voice:** Hands-free conversation mode for task chats ([123249810](https://github.com/debuglebowski/slayzone/commit/123249810))
- **voice:** Word-confirmed barge-in, ignore coughs ([eaa670404](https://github.com/debuglebowski/slayzone/commit/eaa670404))
- **voice:** Show conversation mode only where the models are installed ([54c731fad](https://github.com/debuglebowski/slayzone/commit/54c731fad))
- **task:** Card-row contract; task page waits for a full row ([4ef19b1f4](https://github.com/debuglebowski/slayzone/commit/4ef19b1f4))
- **mobile:** IPhone-opened task opens on desktop ([3cc0d0edd](https://github.com/debuglebowski/slayzone/commit/3cc0d0edd))
- **push:** Hub sends phone notifications when an agent needs attention ([0de4fe711](https://github.com/debuglebowski/slayzone/commit/0de4fe711))
- **computer:** Idle-close hibernates idle chats on computers ([d2378455e](https://github.com/debuglebowski/slayzone/commit/d2378455e))
- **search:** Task search on the hub; palette adds its hits ([585379797](https://github.com/debuglebowski/slayzone/commit/585379797))

### 🔥 Performance

- **app:** New temp task no longer re-renders every tab page ([2510c0669](https://github.com/debuglebowski/slayzone/commit/2510c0669))
- **board:** Stop full board reloads on focus and most writes ([7180451d7](https://github.com/debuglebowski/slayzone/commit/7180451d7))
- **board:** Default hub's board never stale; no reload on task-page mount ([fb9acddde](https://github.com/debuglebowski/slayzone/commit/fb9acddde))
- **board:** Board serves card rows to clients that ask ([2c99b5303](https://github.com/debuglebowski/slayzone/commit/2c99b5303))
- **board:** Send board rows as columns ([a03aee59f](https://github.com/debuglebowski/slayzone/commit/a03aee59f))
- **board:** No archived rows on the board; mobile columns; move push ([5634a7224](https://github.com/debuglebowski/slayzone/commit/5634a7224))

### 🩹 Fixes

- **shortcuts:** A local edit is never overwritten by the hub's older map ([2c6e50faa](https://github.com/debuglebowski/slayzone/commit/2c6e50faa))
- **terminal:** Chat start probes login-shell PATH without blocking ([46b6e4fd6](https://github.com/debuglebowski/slayzone/commit/46b6e4fd6))
- **worktrees:** Hub git spawns probe login-shell PATH without blocking ([46c1d543d](https://github.com/debuglebowski/slayzone/commit/46c1d543d))
- **migrations:** Mask store-session bootedAt structurally ([58c312e37](https://github.com/debuglebowski/slayzone/commit/58c312e37))
- **client-host:** Review 1 — mirror user edits only, sticky downloaded update, cross-tab sync ([32a569d41](https://github.com/debuglebowski/slayzone/commit/32a569d41))
- **settings:** Onboarding ack no longer remounts project page ([1d01e7ab3](https://github.com/debuglebowski/slayzone/commit/1d01e7ab3))
- **editor:** Load expanded folders with unknown contents ([9b1c4f3ef](https://github.com/debuglebowski/slayzone/commit/9b1c4f3ef))
- **tabs:** Agreed hub tab list = what hub holds ([1b06a2b9d](https://github.com/debuglebowski/slayzone/commit/1b06a2b9d))
- **chat:** Hold restored scroll anchor while rows settle ([2d756b814](https://github.com/debuglebowski/slayzone/commit/2d756b814))
- **client-host:** CAS hub adoption; wake watchdog catches minute-long sleeps ([88c1cdcbc](https://github.com/debuglebowski/slayzone/commit/88c1cdcbc))
- **hub:** Restart never hangs on an open client socket (review H1) ([c1ad08ef6](https://github.com/debuglebowski/slayzone/commit/c1ad08ef6))
- **backup:** Restored DB proves it starts or is rolled back (review H3, M2, L3) ([ee7105cd3](https://github.com/debuglebowski/slayzone/commit/ee7105cd3))
- **hub:** Hub key never in env, unreadable desktop key replaced (review H2, M1, L1, L2, L4, L5, L6) ([fce6dcf52](https://github.com/debuglebowski/slayzone/commit/fce6dcf52))
- **app:** Isolate each set-aside key read ([e14d31c3d](https://github.com/debuglebowski/slayzone/commit/e14d31c3d))
- **backup:** Journaled rollback/confirm, replaced file kept (review-2 M1, L1, L2, L6) ([50ff7dcd0](https://github.com/debuglebowski/slayzone/commit/50ff7dcd0))
- **hub:** Late keychain key reaches running hub; exit 75 always (review-2 L3, L4, L5, L8) ([3338a9ca5](https://github.com/debuglebowski/slayzone/commit/3338a9ca5))
- **hub:** One hub per root, OS-held lock (review-2 L7) ([d371f3c5d](https://github.com/debuglebowski/slayzone/commit/d371f3c5d))
- **hub:** Read later keys without blocking exit ([f4cdd995a](https://github.com/debuglebowski/slayzone/commit/f4cdd995a))
- **board:** Load-reason diagnostic survives renderer privacy filter ([27a4ce494](https://github.com/debuglebowski/slayzone/commit/27a4ce494))
- **computer:** Superseded session host exits 0 so pre-lock launchers stop ([467be4ae1](https://github.com/debuglebowski/slayzone/commit/467be4ae1))
- **ci:** Lint green — voice @source, formatting, hook dep, register new suites ([e20ca2364](https://github.com/debuglebowski/slayzone/commit/e20ca2364))
- **integrations:** Give up a failing post-migration compaction after 3 starts; offer restart for an unreadable key ([60500938c](https://github.com/debuglebowski/slayzone/commit/60500938c))
- **hub:** Never serve a restore whose confirm record failed ([2e5b8e96c](https://github.com/debuglebowski/slayzone/commit/2e5b8e96c))
- **supervisor:** A hub applying a staged restore gets 15 min to boot, not 10 s ([4af49cd3b](https://github.com/debuglebowski/slayzone/commit/4af49cd3b))
- **shortcuts:** An edit before the one-time adoption is laid over the hub's map ([a886f0a7c](https://github.com/debuglebowski/slayzone/commit/a886f0a7c))
- **chat:** One active chat per tab; move-in no longer leaves an empty duplicate ([687b9f53f](https://github.com/debuglebowski/slayzone/commit/687b9f53f))

### 💅 Refactors

- **platform:** Service unit names in a lean leaf; restore UI lint ([570eb6d25](https://github.com/debuglebowski/slayzone/commit/570eb6d25))
- **task:** Task page reads its full row from task.get ([808a74783](https://github.com/debuglebowski/slayzone/commit/808a74783))
- **computer:** Rename autoUpgrade to followHubVersion ([6fe39d56b](https://github.com/debuglebowski/slayzone/commit/6fe39d56b))

### 📖 Documentation

- **plans:** Mobile push notifications via Expo ([d03b2e95b](https://github.com/debuglebowski/slayzone/commit/d03b2e95b))

### 🏡 Chore

- **app:** HubTaskEvents raise catch returns undefined (biome noEmptyBlockStatements) ([d18878d81](https://github.com/debuglebowski/slayzone/commit/d18878d81))
- **nix:** Update sources to 0.44.0 ([7c04dc7ae](https://github.com/debuglebowski/slayzone/commit/7c04dc7ae))
- **mobile:** Bump iOS build number to 6 ([b4e95bebd](https://github.com/debuglebowski/slayzone/commit/b4e95bebd))
- **api:** Ack hub.describe dataGeneration in api-compat ([d8a4aad81](https://github.com/debuglebowski/slayzone/commit/d8a4aad81))
- **hub:** Lint — comment the no-op watcher stop ([a339bf154](https://github.com/debuglebowski/slayzone/commit/a339bf154))
- **mobile:** Bump iOS build number to 7 ([a00315288](https://github.com/debuglebowski/slayzone/commit/a00315288))
- **api:** Ack push.* in api-compat; prune stale sharing ack ([26136c843](https://github.com/debuglebowski/slayzone/commit/26136c843))

### ✅ Tests

- **e2e:** Client-local settings drive menu + work in remote mode ([b3ac284e7](https://github.com/debuglebowski/slayzone/commit/b3ac284e7))
- **e2e:** Rebind Global Settings, not the task-panel Settings shortcut ([d44c8cc7a](https://github.com/debuglebowski/slayzone/commit/d44c8cc7a))
- **computer:** Pty-direct paging test independent of read coalescing ([1a2b2dc0a](https://github.com/debuglebowski/slayzone/commit/1a2b2dc0a))
- **computer:** Dispatch-network-controls fixture races + silent hangs ([b5f5195fb](https://github.com/debuglebowski/slayzone/commit/b5f5195fb))
- **migrations:** V0.44.0 persona ([64c0f7cf3](https://github.com/debuglebowski/slayzone/commit/64c0f7cf3))
- **terminal:** Delivery-states test waits for answered, not 30ms ([c93250d3f](https://github.com/debuglebowski/slayzone/commit/c93250d3f))
- **migrations:** Re-accept persona expected for v225–v227 + 0.44.0 ([e3c894b57](https://github.com/debuglebowski/slayzone/commit/e3c894b57))
- **artifacts:** Close zoom popover before clicking editor ([ef95663c8](https://github.com/debuglebowski/slayzone/commit/ef95663c8))
- **e2e:** Restore from Settings restarts hub, window reloads, app stays up ([f32d18fd3](https://github.com/debuglebowski/slayzone/commit/f32d18fd3))
- **task:** Restore loader tests overwritten by the full-row gate test ([b1f244ce0](https://github.com/debuglebowski/slayzone/commit/b1f244ce0))
- Register main's moved chat-activity/turn-changes suites ([bebe487d7](https://github.com/debuglebowski/slayzone/commit/bebe487d7))
- **api:** Add enablePush to describe switches fixture ([70f9260b0](https://github.com/debuglebowski/slayzone/commit/70f9260b0))
- **agent-hooks:** Mock setTaskSearchScope in task/server stand-ins ([c5a0c0705](https://github.com/debuglebowski/slayzone/commit/c5a0c0705))
- **supervisor:** Push switches in the inherited-env fixture; session-host test keeps TEST_ISOLATION_ENV ([76c708a35](https://github.com/debuglebowski/slayzone/commit/76c708a35))
- **supervisor:** Wedge the hub's stop via the probe, not a held socket ([827d128cd](https://github.com/debuglebowski/slayzone/commit/827d128cd))
- **hub:** Device sign-in 403 check ignores the random port ([ca139565a](https://github.com/debuglebowski/slayzone/commit/ca139565a))

### 🎨 Styles

- **migrations:** Biome-format v0.44.0 persona.json ([e4f87e2a9](https://github.com/debuglebowski/slayzone/commit/e4f87e2a9))

### ❤️ Contributors

- Debuglebowski
- Ubuntu

## v0.44.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.43.0...v0.44.0)

### 🚀 Enhancements

- **artifacts:** Add device previews ([9772caf38](https://github.com/debuglebowski/slayzone/commit/9772caf38))
- **artifacts:** Render device frames ([5554f269c](https://github.com/debuglebowski/slayzone/commit/5554f269c))
- **settings:** Full-window Settings view with per-hub pages ([589e11738](https://github.com/debuglebowski/slayzone/commit/589e11738))
- **settings:** Project overrides, device prefs, all projects, hub locks ([7b34d53c7](https://github.com/debuglebowski/slayzone/commit/7b34d53c7))
- **settings:** List Terminal, Editor, Git and Browser under Preferences ([5d2a51ca2](https://github.com/debuglebowski/slayzone/commit/5d2a51ca2))
- **settings:** Fold Panels and hubs in the nav; About, CLI, Labs ([0e625d828](https://github.com/debuglebowski/slayzone/commit/0e625d828))
- **artifacts:** Show artifact title in header when sidebar hidden ([9e4055a9d](https://github.com/debuglebowski/slayzone/commit/9e4055a9d))
- **artifacts:** Expand device preview controls ([7dfe0e17b](https://github.com/debuglebowski/slayzone/commit/7dfe0e17b))
- **artifacts:** Add pinnable toolbar actions ([123a65096](https://github.com/debuglebowski/slayzone/commit/123a65096))
- **tabs:** Share open task tabs between desktop and iPad via the hub ([6469f4a4d](https://github.com/debuglebowski/slayzone/commit/6469f4a4d))
- **artifacts:** Show upload and preview status ([77ed801cb](https://github.com/debuglebowski/slayzone/commit/77ed801cb))
- **mobile:** Artifact zoom control, saved on the artifact ([8cbfd12ff](https://github.com/debuglebowski/slayzone/commit/8cbfd12ff))
- **chat:** Send while attaching waits for the files ([f077cdc2d](https://github.com/debuglebowski/slayzone/commit/f077cdc2d))
- **computer:** Change computer from a dialog; set up the destination in place ([7bccecf65](https://github.com/debuglebowski/slayzone/commit/7bccecf65))
- **sharing:** Add person to a task through one button and a dialog ([a38b9918f](https://github.com/debuglebowski/slayzone/commit/a38b9918f))
- **settings:** Tidy nav — left dots, Panels section, search at bottom ([ac02bd122](https://github.com/debuglebowski/slayzone/commit/ac02bd122))
- **settings:** Hub Overview summary + Computers tab ([15402aecf](https://github.com/debuglebowski/slayzone/commit/15402aecf))
- **settings:** Hide hubs/computers when local hub is the only one ([b9a92646f](https://github.com/debuglebowski/slayzone/commit/b9a92646f))
- **projects:** Set or clone the project's folder on each computer ([df8227a32](https://github.com/debuglebowski/slayzone/commit/df8227a32))
- **sharing:** Put "Add person" next to the sharing dropdown ([9b7d39e5d](https://github.com/debuglebowski/slayzone/commit/9b7d39e5d))
- **sharing:** Share tasks and artifacts with project members only ([abd614975](https://github.com/debuglebowski/slayzone/commit/abd614975))
- **artifacts:** <slay-artifact-controls> for HTML prototype controls ([98f618cf0](https://github.com/debuglebowski/slayzone/commit/98f618cf0))
- **settings:** Per-computer project folders UI ([8bda494e1](https://github.com/debuglebowski/slayzone/commit/8bda494e1))
- **settings:** Hub Projects tab — list + create ([bcd318be1](https://github.com/debuglebowski/slayzone/commit/bcd318be1))
- **hub:** Users tab — add, enable, change role, erase accounts ([fbe593797](https://github.com/debuglebowski/slayzone/commit/fbe593797))
- **artifacts:** Display zoom inside device previews ([8bc6cfb8d](https://github.com/debuglebowski/slayzone/commit/8bc6cfb8d))
- **hub:** Client ↔ hub API version contract ([3a138f909](https://github.com/debuglebowski/slayzone/commit/3a138f909))

### 🔥 Performance

- **git:** Batch git panel reads for remote hubs/computers ([3fddc9fb5](https://github.com/debuglebowski/slayzone/commit/3fddc9fb5))

### 🩹 Fixes

- **computer:** Agent cgroups never kill agents; fall back on cgroup failure ([d145cf917](https://github.com/debuglebowski/slayzone/commit/d145cf917))
- **agent-panels:** Show unreachable hub + retry instead of blank panel ([793451e68](https://github.com/debuglebowski/slayzone/commit/793451e68))
- **terminal:** Prevent dropped prompt submissions ([bb6491d24](https://github.com/debuglebowski/slayzone/commit/bb6491d24))
- **chat:** Open message links in-app, never navigate the app window ([e4e6f9ef5](https://github.com/debuglebowski/slayzone/commit/e4e6f9ef5))
- **cli:** CLI update notice only when CLI is older; themed toast ([1afc538cc](https://github.com/debuglebowski/slayzone/commit/1afc538cc))
- **mobile:** Address iOS QA regressions ([be3c71e1a](https://github.com/debuglebowski/slayzone/commit/be3c71e1a))
- **artifacts:** Upload files to remote hubs ([f27554be6](https://github.com/debuglebowski/slayzone/commit/f27554be6))
- **chat:** Make chat font size scale chat text ([febbb427a](https://github.com/debuglebowski/slayzone/commit/febbb427a))
- **chat:** Block send while attachments upload ([8cc62c4bb](https://github.com/debuglebowski/slayzone/commit/8cc62c4bb))
- **settings:** Keep HubCard's useTRPCClient import for computer health types ([bfa3e54e0](https://github.com/debuglebowski/slayzone/commit/bfa3e54e0))
- **chat:** Load earlier messages at chat end ([f03155b79](https://github.com/debuglebowski/slayzone/commit/f03155b79))
- **mobile:** Keep landscape shortcuts reachable ([76f046575](https://github.com/debuglebowski/slayzone/commit/76f046575))
- **mobile:** Allow chat table swipes on iOS ([4dee0a853](https://github.com/debuglebowski/slayzone/commit/4dee0a853))
- **artifacts:** Keep device-preview touch inside preview ([ccf898c44](https://github.com/debuglebowski/slayzone/commit/ccf898c44))
- **chat:** Narrow side gutter in narrow panes ([5906e0fea](https://github.com/debuglebowski/slayzone/commit/5906e0fea))
- **tasks:** Slay tasks open reaches the window from remote hubs ([38cfb1537](https://github.com/debuglebowski/slayzone/commit/38cfb1537))
- **computer:** One session host launcher per root; crash diagnostics ([3c91968b1](https://github.com/debuglebowski/slayzone/commit/3c91968b1))
- **chat:** Reopen chats after hub reconnect ([bfdd6e6d9](https://github.com/debuglebowski/slayzone/commit/bfdd6e6d9))
- **settings:** Align nav header action, mute section labels ([a97e1ad90](https://github.com/debuglebowski/slayzone/commit/a97e1ad90))
- **settings:** Tighter gap between nav sections ([42235d270](https://github.com/debuglebowski/slayzone/commit/42235d270))
- **computer:** Local link queues write bursts instead of dropping the connector ([51afba89b](https://github.com/debuglebowski/slayzone/commit/51afba89b))
- **ci:** Green main — macOS launcher socket, stale tests, registrations ([46f3f37cc](https://github.com/debuglebowski/slayzone/commit/46f3f37cc))
- **ci:** Lint/format debt, stopped computer waits for its host, test races ([bfa1d5c50](https://github.com/debuglebowski/slayzone/commit/bfa1d5c50))
- **hub-auth:** Node transport caps response body exactly ([0c20b54ca](https://github.com/debuglebowski/slayzone/commit/0c20b54ca))
- **chat:** Cmd+↑/↓ move composer caret before jumping timeline ([c6607d448](https://github.com/debuglebowski/slayzone/commit/c6607d448))
- **artifacts:** Solid device frame rim + black bezel ([01975732f](https://github.com/debuglebowski/slayzone/commit/01975732f))
- **artifacts:** Decode undeclared HTML previews as UTF-8 ([32fcd67fb](https://github.com/debuglebowski/slayzone/commit/32fcd67fb))
- **e2e:** Guard null artifact in 94 device-controls test ([aa24817ff](https://github.com/debuglebowski/slayzone/commit/aa24817ff))
- **computer:** StopTask waits for final pty history write; survive sweep race ([26c37a6ef](https://github.com/debuglebowski/slayzone/commit/26c37a6ef))
- **platform:** One host per root under concurrent launchers ([ea9ba94a0](https://github.com/debuglebowski/slayzone/commit/ea9ba94a0))

### 💅 Refactors

- **tasks:** Name temporary tasks "Temporary N" ([65e288f84](https://github.com/debuglebowski/slayzone/commit/65e288f84))
- **artifacts:** Explicit early return in prototype target effect ([0f948cd80](https://github.com/debuglebowski/slayzone/commit/0f948cd80))

### 📖 Documentation

- Client ↔ hub version compatibility plan ([aad9509bf](https://github.com/debuglebowski/slayzone/commit/aad9509bf))

### 🏡 Chore

- **nix:** Update sources to 0.43.0 ([275085568](https://github.com/debuglebowski/slayzone/commit/275085568))
- **mobile:** Bump iOS build number to 5 ([fe22f69b2](https://github.com/debuglebowski/slayzone/commit/fe22f69b2))
- Ignore .vitest/ cache ([aa06b9e02](https://github.com/debuglebowski/slayzone/commit/aa06b9e02))

### ✅ Tests

- **migrations:** V0.43.0 persona ([88327cf73](https://github.com/debuglebowski/slayzone/commit/88327cf73))
- **migrations:** Refresh p01–p16 expected for v0.43.0 ([b09d53407](https://github.com/debuglebowski/slayzone/commit/b09d53407))
- **e2e:** Stop a hub computer's detached session host too ([74e5ce447](https://github.com/debuglebowski/slayzone/commit/74e5ce447))
- **e2e:** 112's computer stop waits for its session host ([4534e2995](https://github.com/debuglebowski/slayzone/commit/4534e2995))
- **transport:** Make frozen-process watchdog test truly silent ([a3bcc217f](https://github.com/debuglebowski/slayzone/commit/a3bcc217f))
- **artifacts:** Device-preview touch test reliable on Linux CI ([298764da0](https://github.com/debuglebowski/slayzone/commit/298764da0))

### ❤️ Contributors

- Debuglebowski
- Ubuntu

## v0.43.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.42.0...v0.43.0)

### 🚀 Enhancements

- **artifacts:** Isolate HTML preview storage ([b01836004](https://github.com/debuglebowski/slayzone/commit/b01836004))
- **cli:** Chat send --deliver queue|steer, required mid-turn ([58b3e2760](https://github.com/debuglebowski/slayzone/commit/58b3e2760))
- **computer:** Manage agent memory pressure ([10b1d5cb1](https://github.com/debuglebowski/slayzone/commit/10b1d5cb1))

### 🔥 Performance

- **chat:** Accelerate chat history opens ([6a5bb02dd](https://github.com/debuglebowski/slayzone/commit/6a5bb02dd))
- **chat:** Trim cold reads and wire payloads ([8730c23d4](https://github.com/debuglebowski/slayzone/commit/8730c23d4))
- **chat:** Send smaller history windows ([8cde72709](https://github.com/debuglebowski/slayzone/commit/8cde72709))
- **editor:** Sync changed file content ([a4f4fc20b](https://github.com/debuglebowski/slayzone/commit/a4f4fc20b))
- **mobile:** Patch changed board rows ([1a5edf3f2](https://github.com/debuglebowski/slayzone/commit/1a5edf3f2))
- **artifacts:** Stream binary range replies ([ecb7a80b0](https://github.com/debuglebowski/slayzone/commit/ecb7a80b0))
- **chat:** Pack open snapshots ([9378fd04f](https://github.com/debuglebowski/slayzone/commit/9378fd04f))

### 🩹 Fixes

- **terminal:** Reload task tabs after hub reconnect ([5a09c61ec](https://github.com/debuglebowski/slayzone/commit/5a09c61ec))
- **web-shell:** Open links in viewer browser ([2f8cc6414](https://github.com/debuglebowski/slayzone/commit/2f8cc6414))
- **agent-panels:** Run global agent on the project's own hub ([274fa7bd6](https://github.com/debuglebowski/slayzone/commit/274fa7bd6))
- **chat:** Refuse steer while a stop is pending ([9b2758e07](https://github.com/debuglebowski/slayzone/commit/9b2758e07))
- **editor:** Queued saves use prior result; no stale-offset edits after failed save ([646763cc5](https://github.com/debuglebowski/slayzone/commit/646763cc5))
- **computer:** Memory gating remote-only, foreground never waits, stable host config key ([68b429109](https://github.com/debuglebowski/slayzone/commit/68b429109))

### 🏡 Chore

- **mobile:** Bump iOS build number to 4 ([181d322b6](https://github.com/debuglebowski/slayzone/commit/181d322b6))
- **nix:** Update sources to 0.42.0 ([e5305f4fa](https://github.com/debuglebowski/slayzone/commit/e5305f4fa))
- **mobile:** Pin Apple team id ([fd95fe040](https://github.com/debuglebowski/slayzone/commit/fd95fe040))

### ✅ Tests

- **migrations:** V0.42.0 persona ([7357f5c63](https://github.com/debuglebowski/slayzone/commit/7357f5c63))
- Update stale expectations, register suite, fix lint ([8b1e2dec2](https://github.com/debuglebowski/slayzone/commit/8b1e2dec2))

### ❤️ Contributors

- Debuglebowski
- Ubuntu

## v0.42.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.41.1...v0.42.0)

### 🚀 Enhancements

- **access:** T-100 sharing core — project members, private tasks, task/artifact grants, roles ([8ff179197](https://github.com/debuglebowski/slayzone/commit/8ff179197))
- **sharing:** Sharing router — members, task visibility/grants, artifact grants, directory ([6c7d76c63](https://github.com/debuglebowski/slayzone/commit/6c7d76c63))
- **sharing:** Shared artifacts move to the hub ([19f153583](https://github.com/debuglebowski/slayzone/commit/19f153583))
- **sharing:** Erasing an account erases its private tasks in shared projects and its shares ([3fee028a4](https://github.com/debuglebowski/slayzone/commit/3fee028a4))
- **sharing:** Sharing UI — Members tab, task sharing card, file share, shared with me ([ce9a1b62c](https://github.com/debuglebowski/slayzone/commit/ce9a1b62c))
- **sharing:** Assign a task to a hub user ([8646dea1e](https://github.com/debuglebowski/slayzone/commit/8646dea1e))
- **sharing:** Members see why a shared task's agent pane is empty ([9e2361500](https://github.com/debuglebowski/slayzone/commit/9e2361500))
- **sharing:** Every tab records the one user it belongs to ([6a0d67640](https://github.com/debuglebowski/slayzone/commit/6a0d67640))
- **test:** Heavy local runs take machine-wide CI lock ([0955c5734](https://github.com/debuglebowski/slayzone/commit/0955c5734))
- **test:** Cap direct vitest runs at half the cores ([a82e4c692](https://github.com/debuglebowski/slayzone/commit/a82e4c692))
- **test:** Heavy local runs take machine-wide CI lock ([96e3cd5c8](https://github.com/debuglebowski/slayzone/commit/96e3cd5c8))
- **test:** Cap direct vitest runs at half the cores ([f9f4e4e8e](https://github.com/debuglebowski/slayzone/commit/f9f4e4e8e))
- **sharing:** A user's request only reaches that user's own computers ([5f2026810](https://github.com/debuglebowski/slayzone/commit/5f2026810))
- **sharing:** Personal workspaces — each user runs a task on their own computer ([b61443f61](https://github.com/debuglebowski/slayzone/commit/b61443f61))
- **sharing:** Personal workspaces carry their own folders and branch ([80fe83c42](https://github.com/debuglebowski/slayzone/commit/80fe83c42))
- **sharing:** Members may run a shared task's work on their own computers ([a329f96e5](https://github.com/debuglebowski/slayzone/commit/a329f96e5))
- **sharing:** Spawns go to the computer of the tab's owner ([f0fbbf877](https://github.com/debuglebowski/slayzone/commit/f0fbbf877))
- **sharing:** Members start their own agents in a shared task's agent pane ([18e0dab60](https://github.com/debuglebowski/slayzone/commit/18e0dab60))
- **sharing:** Lifecycle of members' own runtime ([deda57df4](https://github.com/debuglebowski/slayzone/commit/deda57df4))
- **mobile:** IOS builds take machine-wide CI lock ([71226ed8a](https://github.com/debuglebowski/slayzone/commit/71226ed8a))
- **mobile:** Chat-first task page with info sheet ([a51fa1756](https://github.com/debuglebowski/slayzone/commit/a51fa1756))
- **sharing:** View-only task page, files and board for View members ([17befba25](https://github.com/debuglebowski/slayzone/commit/17befba25))
- **mobile:** Task page with floating glass top bar, status island and tab bar ([261259e30](https://github.com/debuglebowski/slayzone/commit/261259e30))
- **computers:** Migrate a full task between computers ([7bf094ff0](https://github.com/debuglebowski/slayzone/commit/7bf094ff0))
- **chat:** Lifecycle model is the server's turn status by default ([9f8dd1d2e](https://github.com/debuglebowski/slayzone/commit/9f8dd1d2e))
- **chat:** A tab instance publishes its turn status on hydrate ([e62b330fc](https://github.com/debuglebowski/slayzone/commit/e62b330fc))
- **chat:** Reconnect recovery — panels catch up with the server's state ([9269295ea](https://github.com/debuglebowski/slayzone/commit/9269295ea))
- **transport:** Keepalive pings on the hub socket ([cc3ca86ae](https://github.com/debuglebowski/slayzone/commit/cc3ca86ae))
- **chat:** Panels say "Reconnecting…" instead of a stale turn state ([b43e32877](https://github.com/debuglebowski/slayzone/commit/b43e32877))

### 🔥 Performance

- **task:** Board-tasks readers O(1) per board patch ([ef27c8314](https://github.com/debuglebowski/slayzone/commit/ef27c8314))
- **projects:** View-only readers share one cache listener ([98c7f64e7](https://github.com/debuglebowski/slayzone/commit/98c7f64e7))

### 🩹 Fixes

- **export:** Keep crashpad on Linux; watch retitled renderers ([2322bdb39](https://github.com/debuglebowski/slayzone/commit/2322bdb39))
- **chat:** Lifecycle model hears a process stop request ([79c61f108](https://github.com/debuglebowski/slayzone/commit/79c61f108))
- **computer:** Shim import.meta.url in CJS bundle ([75fa4c955](https://github.com/debuglebowski/slayzone/commit/75fa4c955))
- **chat:** Restored chat waits for its computer instead of failing ([146f9bf48](https://github.com/debuglebowski/slayzone/commit/146f9bf48))
- **chat:** Closing a never-started chat leaves the model not started ([e9122a4b6](https://github.com/debuglebowski/slayzone/commit/e9122a4b6))
- **mobile:** UI/UX review fixes before test users ([e5fdee3b3](https://github.com/debuglebowski/slayzone/commit/e5fdee3b3))
- **chat:** Message written during a self-started turn doesn't replace it ([c60909e7a](https://github.com/debuglebowski/slayzone/commit/c60909e7a))
- **hub:** Drop warm-agent hooks quietly, not as not_owner ([acb5601a1](https://github.com/debuglebowski/slayzone/commit/acb5601a1))
- **mobile:** Ios build opens app on its own Metro ([bf33fdef5](https://github.com/debuglebowski/slayzone/commit/bf33fdef5))
- **mobile:** Ios build opens app on its own Metro ([a96447094](https://github.com/debuglebowski/slayzone/commit/a96447094))
- **chat:** Retry after a failed agent start ([2337c132a](https://github.com/debuglebowski/slayzone/commit/2337c132a))
- **chat:** Hub stamps owner task scope on chat controls ([88c7c7f50](https://github.com/debuglebowski/slayzone/commit/88c7c7f50))
- **sharing:** Board reloads on access change; web shell gets Shared with me ([ac5436779](https://github.com/debuglebowski/slayzone/commit/ac5436779))
- **mobile:** Info sheet content no longer covers title ([d1cb0fc31](https://github.com/debuglebowski/slayzone/commit/d1cb0fc31))
- **sharing:** Members' agent turns and git diffs reach them live ([a19aa287e](https://github.com/debuglebowski/slayzone/commit/a19aa287e))
- **chat:** Randomized lifecycle tests; fixes they found ([c7431d295](https://github.com/debuglebowski/slayzone/commit/c7431d295))
- **deps:** Hono 4.13.16, @hono/node-server 2.1.6, node-forge 1.4.3 ([f962da4cf](https://github.com/debuglebowski/slayzone/commit/f962da4cf))
- **task:** Isolate per-member worktree cleanup ([5286e15f0](https://github.com/debuglebowski/slayzone/commit/5286e15f0))
- **computers:** Task-move CI regressions ([a6f7f620d](https://github.com/debuglebowski/slayzone/commit/a6f7f620d))
- **ci-lock:** No handler gap while spawning the command ([0acef0156](https://github.com/debuglebowski/slayzone/commit/0acef0156))
- **chat:** "No" on a self-started turn's prompt ends it at its interrupted marker ([2b9ea34b4](https://github.com/debuglebowski/slayzone/commit/2b9ea34b4))
- **terminal:** Tab dots survive a hub outage and re-sync on reconnect ([210ea44ff](https://github.com/debuglebowski/slayzone/commit/210ea44ff))
- Green e2e + unit suites ([393e9d742](https://github.com/debuglebowski/slayzone/commit/393e9d742))
- **chat:** Lifecycle-model regressions in 6 chat e2e specs ([445649b06](https://github.com/debuglebowski/slayzone/commit/445649b06))

### 💅 Refactors

- **mobile:** Show main agent only, drop agent tabs ([da539b6fc](https://github.com/debuglebowski/slayzone/commit/da539b6fc))
- **chat:** Lifecycle model is the only mode — drop shadow/legacy ([d64c5dcb9](https://github.com/debuglebowski/slayzone/commit/d64c5dcb9))

### 🏡 Chore

- **nix:** Update sources to 0.41.1 ([44e0f97bf](https://github.com/debuglebowski/slayzone/commit/44e0f97bf))

### ✅ Tests

- **sharing:** Type the stand-in version rows ([d12d97f48](https://github.com/debuglebowski/slayzone/commit/d12d97f48))
- **sharing:** Register the sharing and artifact-promotion suites ([f63d3f234](https://github.com/debuglebowski/slayzone/commit/f63d3f234))
- **export:** CI diagnostics for the 3 Linux-only render failures ([b8d278934](https://github.com/debuglebowski/slayzone/commit/b8d278934))
- Drop stale web-shell zip-stream registration (moved to task-artifacts) ([7434b207d](https://github.com/debuglebowski/slayzone/commit/7434b207d))
- **sharing:** Members' paths stay on their own computer; personal computers only tracked ([88129c8a4](https://github.com/debuglebowski/slayzone/commit/88129c8a4))
- **migrations:** V0.41.1 persona ([782302ac0](https://github.com/debuglebowski/slayzone/commit/782302ac0))
- **computer:** Deflake network-controls native fixture ([4a9c03058](https://github.com/debuglebowski/slayzone/commit/4a9c03058))
- **personas:** Update snapshots to v222 ([4c932d091](https://github.com/debuglebowski/slayzone/commit/4c932d091))
- **e2e:** Sharing between two people on a login hub ([6b9a68b15](https://github.com/debuglebowski/slayzone/commit/6b9a68b15))
- **chat:** Every transport test fails on a lifecycle disagreement; fix them ([71b1ea493](https://github.com/debuglebowski/slayzone/commit/71b1ea493))
- Register 2 unlisted tests ([33c0d4fee](https://github.com/debuglebowski/slayzone/commit/33c0d4fee))
- **mobile:** 5s async wait for cold-cache CI renders ([3a06a779a](https://github.com/debuglebowski/slayzone/commit/3a06a779a))
- **chat:** Compaction no-write-lost test deletes only seeded rows ([be0bf7f48](https://github.com/debuglebowski/slayzone/commit/be0bf7f48))
- **chat:** Wait for async status/queue gate in 2 flaky tests ([6627816af](https://github.com/debuglebowski/slayzone/commit/6627816af))
- **chat:** E2e — hub killed mid-turn: "Reconnecting…", then server state, no reload ([03f37c31d](https://github.com/debuglebowski/slayzone/commit/03f37c31d))

### ❤️ Contributors

- Debuglebowski
- Ubuntu

## v0.41.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.41.0...v0.41.1)

v0.41.0 never shipped on desktop (its Linux, Windows x64 and macOS arm64 builds failed the packaged-size check); its npm packages did publish. v0.41.1 ships v0.41.0's changes, including computer protocol v9, plus the fix below.

### 🩹 Fixes

- **artifacts:** Desktop zip uses shared encoder; drop archiver ([461b45eab](https://github.com/debuglebowski/slayzone/commit/461b45eab))

### ✅ Tests

- **computer-runtime:** Named pipe for local-link pair on Windows ([1cfe510c8](https://github.com/debuglebowski/slayzone/commit/1cfe510c8))
- **watcher:** Fail fs.watch natively on Linux too ([3061e541f](https://github.com/debuglebowski/slayzone/commit/3061e541f))
- **hub:** Await assertTaskActive in restore matrix ([769d3cd69](https://github.com/debuglebowski/slayzone/commit/769d3cd69))
- **chat-runtime:** Replaced publication source gets a new inode ([66df3bea8](https://github.com/debuglebowski/slayzone/commit/66df3bea8))
- Register TerminalContainer + benignWindowError suites ([5b84aa3f6](https://github.com/debuglebowski/slayzone/commit/5b84aa3f6))

### 🎨 Styles

- **terminal:** Biome format codex chat session + transport test ([97c67a545](https://github.com/debuglebowski/slayzone/commit/97c67a545))

### ❤️ Contributors

- Debuglebowski

## v0.41.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.40.0...v0.41.0)

### ⚠️ Breaking Changes

- **computer:** Computer protocol v8 → v9 ([6755cc747](https://github.com/debuglebowski/slayzone/commit/6755cc747)). Update hubs and connected computers together; a v9 hub refuses v8 computers (every computer must serve ranged reads).

### 🚀 Enhancements

- **artifacts:** Clients render PDF/PNG/HTML exports ([db1b18d90](https://github.com/debuglebowski/slayzone/commit/db1b18d90))
- **artifacts:** Clients save file/folder/zip downloads ([b99fd8a9e](https://github.com/debuglebowski/slayzone/commit/b99fd8a9e))
- **browser:** Client hosts browser panel; hub relays slay browser ([8d16bca3c](https://github.com/debuglebowski/slayzone/commit/8d16bca3c))
- Add task and project move/copy UI and CLI ([f30d1694c](https://github.com/debuglebowski/slayzone/commit/f30d1694c))
- **terminal:** Auto-resume unexpectedly killed agents; computer stall detector ([7ba11fde9](https://github.com/debuglebowski/slayzone/commit/7ba11fde9))
- **projects:** Add folder relocation ([721c7bcb3](https://github.com/debuglebowski/slayzone/commit/721c7bcb3))
- **sidebar:** Improve grouping and scrolling ([70b40d149](https://github.com/debuglebowski/slayzone/commit/70b40d149))
- **chat:** Store chat images as blobs ([2faab0001](https://github.com/debuglebowski/slayzone/commit/2faab0001))
- **artifacts:** Play video artifacts, seekable via range reads ([e489ae7e6](https://github.com/debuglebowski/slayzone/commit/e489ae7e6))
- **chat:** Chat font size setting + per-chat override ([7ada8b439](https://github.com/debuglebowski/slayzone/commit/7ada8b439))
- **artifacts:** Audio, diff, zip, font viewers; subtitles; mobile player ([6aedc2d0c](https://github.com/debuglebowski/slayzone/commit/6aedc2d0c))
- **platform:** Stall verdict and paging/load evidence ([8d62ef10f](https://github.com/debuglebowski/slayzone/commit/8d62ef10f))
- **computer:** Adopt a live pty instead of replacing it ([428d83463](https://github.com/debuglebowski/slayzone/commit/428d83463))
- **terminal:** Hub adopts surviving terminal sessions ([b6cc8c6bf](https://github.com/debuglebowski/slayzone/commit/b6cc8c6bf))
- **terminal:** Surface unattached sessions; in-tab not-attached overlay ([8bd87bbfe](https://github.com/debuglebowski/slayzone/commit/8bd87bbfe))
- **browser:** Isolated browser for untrusted callers — review 4 part B ([7740d90f0](https://github.com/debuglebowski/slayzone/commit/7740d90f0))
- **chat:** Swappable chat store connection ([051bad816](https://github.com/debuglebowski/slayzone/commit/051bad816))
- **chat:** Opt-in chat.sqlite compaction service ([cb76696d7](https://github.com/debuglebowski/slayzone/commit/cb76696d7))
- **settings:** Reclaim chat storage from Settings ([a72ef01c8](https://github.com/debuglebowski/slayzone/commit/a72ef01c8))
- **computer:** BoundedReads capability, page/byte-range helpers, REST 413 ([a62af1eb1](https://github.com/debuglebowski/slayzone/commit/a62af1eb1))
- **worktrees:** Lazy, paged ignored-file tree for Copy files ([df4859135](https://github.com/debuglebowski/slayzone/commit/df4859135))
- **worktrees:** Paged git diffs ([2edadb2b5](https://github.com/debuglebowski/slayzone/commit/2edadb2b5))
- **chat:** Ranged byte reads for artifacts, archives and attachments ([41c5450dc](https://github.com/debuglebowski/slayzone/commit/41c5450dc))
- **chat:** Chunked uploads to computers; ranged-read content parity ([360b6b0fe](https://github.com/debuglebowski/slayzone/commit/360b6b0fe))
- **worktrees:** Page commits-since; bound setup-script reply ([54bdd0613](https://github.com/debuglebowski/slayzone/commit/54bdd0613))
- **chat:** Publish server turn status; composer follows it when authoritative ([2cba08c30](https://github.com/debuglebowski/slayzone/commit/2cba08c30))
- **chat:** Lifecycle model is the server status in authoritative mode ([7138db356](https://github.com/debuglebowski/slayzone/commit/7138db356))
- **sidebar:** Cmd+Click tab close X also shuts down agent ([e95d1d1fd](https://github.com/debuglebowski/slayzone/commit/e95d1d1fd))

### 🔥 Performance

- **chat:** Index the session ledger's per-conversation probes ([0e8b5a8e6](https://github.com/debuglebowski/slayzone/commit/0e8b5a8e6))
- **chat:** Prompt summaries read an event-marker index ([97d5d9368](https://github.com/debuglebowski/slayzone/commit/97d5d9368))
- **computer:** Cache canonical jail roots, yield in hashFiles judging ([c78c15513](https://github.com/debuglebowski/slayzone/commit/c78c15513))
- **computer:** Request log appends off the main thread ([78ff488b6](https://github.com/debuglebowski/slayzone/commit/78ff488b6))
- **hub:** Coalesce agent-session refreshes and summary requests ([56333fdc7](https://github.com/debuglebowski/slayzone/commit/56333fdc7))
- **chat:** Sliced timeline flush/drop, no page parsing on restore ([a1fbbd896](https://github.com/debuglebowski/slayzone/commit/a1fbbd896))
- **chat:** Blob backfill reads row sizes first ([73e3b1ea0](https://github.com/debuglebowski/slayzone/commit/73e3b1ea0))
- **chat:** Stream session-move exports from a WAL snapshot ([0044d9080](https://github.com/debuglebowski/slayzone/commit/0044d9080))
- **computer:** Compact stall log lines; final-check fixes ([79ee64cac](https://github.com/debuglebowski/slayzone/commit/79ee64cac))
- **chat:** Throttled batched copy instead of VACUUM INTO ([a148c65d7](https://github.com/debuglebowski/slayzone/commit/a148c65d7))
- **chat:** Chat store never fsyncs on the main thread ([1bfe5f3b1](https://github.com/debuglebowski/slayzone/commit/1bfe5f3b1))

### 🩹 Fixes

- **worktrees:** Git diff store keeps one transport per hub ([7ded10832](https://github.com/debuglebowski/slayzone/commit/7ded10832))
- **artifacts:** Address export review 1 findings ([bfc7355e0](https://github.com/debuglebowski/slayzone/commit/bfc7355e0))
- **artifacts:** Address export review 2 findings ([6755cc747](https://github.com/debuglebowski/slayzone/commit/6755cc747))
- **artifacts:** Address export review 3 findings ([c4f470e38](https://github.com/debuglebowski/slayzone/commit/c4f470e38))
- **artifacts:** Address export review 4 findings ([8dba4e6ec](https://github.com/debuglebowski/slayzone/commit/8dba4e6ec))
- **export:** Review 5 — no-clobber safety, isolated renders, crash/hang handling ([a96c630c2](https://github.com/debuglebowski/slayzone/commit/a96c630c2))
- Bound chat restoration and recover liveness ([5fa725cfa](https://github.com/debuglebowski/slayzone/commit/5fa725cfa))
- **computers:** Reconnect no longer kills live agents ([0732a11d6](https://github.com/debuglebowski/slayzone/commit/0732a11d6))
- **computers:** Oversized reply fails one request, not the socket ([274a416aa](https://github.com/debuglebowski/slayzone/commit/274a416aa))
- **app:** Preview files that live on a remote hub or computer ([3f5b135ec](https://github.com/debuglebowski/slayzone/commit/3f5b135ec))
- **chat:** Page every chat history read ([3105bd6bf](https://github.com/debuglebowski/slayzone/commit/3105bd6bf))
- Negotiate file hashing on reconnect ([0db0fa3aa](https://github.com/debuglebowski/slayzone/commit/0db0fa3aa))
- **ui:** Add icons to icon-less menu rows breaking subgrid alignment ([b71c008f4](https://github.com/debuglebowski/slayzone/commit/b71c008f4))
- **artifacts:** Theme bg behind HTML preview, no white flash ([621df2e00](https://github.com/debuglebowski/slayzone/commit/621df2e00))
- **artifacts:** No freeze or overwrite on binary/large artifacts ([8c47ac8ec](https://github.com/debuglebowski/slayzone/commit/8c47ac8ec))
- **chat:** Move timeline work off request thread ([7f8ba7b66](https://github.com/debuglebowski/slayzone/commit/7f8ba7b66))
- **export:** Review 6 — hangs, dialogs, no-clobber CLI saves, mobile html PDF ([9e1adbeee](https://github.com/debuglebowski/slayzone/commit/9e1adbeee))
- **export:** Review 7 — sandboxed mobile html PDF, CLI stall + zip errors, desktop leaks ([ce0588660](https://github.com/debuglebowski/slayzone/commit/ce0588660))
- **export:** Review 8 — print/download in export window, truncated downloads, safe names ([707fb7e70](https://github.com/debuglebowski/slayzone/commit/707fb7e70))
- **api:** Classify artifacts.readText in admin, owner and scope policies ([73f14688c](https://github.com/debuglebowski/slayzone/commit/73f14688c))
- **artifacts:** No freeze on very long lines in code view ([6bd8889bd](https://github.com/debuglebowski/slayzone/commit/6bd8889bd))
- **computer:** Review-1 lows (root-only path memo, log rotation, backfill skip) ([33a22384b](https://github.com/debuglebowski/slayzone/commit/33a22384b))
- **computer:** Satisfy integration checks ([fb81127c4](https://github.com/debuglebowski/slayzone/commit/fb81127c4))
- **transport:** Bound every hub WebSocket handshake ([ade3a6ffa](https://github.com/debuglebowski/slayzone/commit/ade3a6ffa))
- **transport:** Reconnect loop never closes a healthy socket; connect trace ([dab1e2be4](https://github.com/debuglebowski/slayzone/commit/dab1e2be4))
- **transport:** Wake retries and fence stale sockets ([1bd99668f](https://github.com/debuglebowski/slayzone/commit/1bd99668f))
- **transport:** Retry after handshake deadlines ([16bd5ffd5](https://github.com/debuglebowski/slayzone/commit/16bd5ffd5))
- **terminal:** Review-1 fixes for session adoption ([1f5c075d1](https://github.com/debuglebowski/slayzone/commit/1f5c075d1))
- **terminal:** Preserve explicit restart intent ([9b0639d07](https://github.com/debuglebowski/slayzone/commit/9b0639d07))
- **terminal:** Bound orphan cleanup lifecycle ([994df27ed](https://github.com/debuglebowski/slayzone/commit/994df27ed))
- **terminal:** Own adoption through manager handoff ([34423e529](https://github.com/debuglebowski/slayzone/commit/34423e529))
- **terminal:** Requested kill never spawns a recovery shell ([35fee54b7](https://github.com/debuglebowski/slayzone/commit/35fee54b7))
- **chat:** Page openTimeline's tail; split oversized timeline pages ([d9a4f810c](https://github.com/debuglebowski/slayzone/commit/d9a4f810c))
- **computer:** Session host logs to computer.log; logs rotate while running ([5e5f26c09](https://github.com/debuglebowski/slayzone/commit/5e5f26c09))
- **computer:** Trust host chat capabilities ([101155240](https://github.com/debuglebowski/slayzone/commit/101155240))
- **chat:** Page exports and clean failed readers ([215a087aa](https://github.com/debuglebowski/slayzone/commit/215a087aa))
- **chat:** Pace timeline replacement and metadata ([e220b2c22](https://github.com/debuglebowski/slayzone/commit/e220b2c22))
- **chat:** Size historical rows after undo ([f4b592cfc](https://github.com/debuglebowski/slayzone/commit/f4b592cfc))
- **chat:** Retain unreplayable legacy migration history ([a018a93b9](https://github.com/debuglebowski/slayzone/commit/a018a93b9))
- **chat:** Bind legacy cleanup to source proof ([edfc97a1b](https://github.com/debuglebowski/slayzone/commit/edfc97a1b))
- **chat:** Resume authorized legacy cleanup ([a1fc8319c](https://github.com/debuglebowski/slayzone/commit/a1fc8319c))
- **export:** Review 9 — no download or navigation escapes, zip64 local headers ([c542e3341](https://github.com/debuglebowski/slayzone/commit/c542e3341))
- **browser:** Screenshot bytes to requester; camera on client host ([344344a23](https://github.com/debuglebowski/slayzone/commit/344344a23))
- **export:** Review 10 follow-ups — own print, closed viewer, streamed html pdf, http downloads, liveness flake ([a96f52c5e](https://github.com/debuglebowski/slayzone/commit/a96f52c5e))
- **browser:** Client guards relayed requests; review 1 fixes ([f1df0444d](https://github.com/debuglebowski/slayzone/commit/f1df0444d))
- **browser:** Close loopback pivot; per-hub partitions; review 2 fixes ([c97776bae](https://github.com/debuglebowski/slayzone/commit/c97776bae))
- **browser:** Principled boundary for untrusted panel tabs; review 3 ([0ce5643e4](https://github.com/debuglebowski/slayzone/commit/0ce5643e4))
- **browser:** Review 4 part A — principal-bound relay, dns-checked hub urls, host check on every request ([0567904d3](https://github.com/debuglebowski/slayzone/commit/0567904d3))
- **browser:** Review 5 — untrusted permissions deny-by-default, agent tabs truly isolated ([0d7e28ac5](https://github.com/debuglebowski/slayzone/commit/0d7e28ac5))
- **browser:** Review 6 — remote-hub web panels untrusted, user local nav in own remote tabs ([ae911ec71](https://github.com/debuglebowski/slayzone/commit/ae911ec71))
- **browser:** Review 7 follow-ups — user-opened local tab works, link act = that link, hub reload untrusted ([514f0b878](https://github.com/debuglebowski/slayzone/commit/514f0b878))
- **chat:** Guard lifecycle races ([4c4b8ac67](https://github.com/debuglebowski/slayzone/commit/4c4b8ac67))
- **chat:** Background child tools don't reopen or unpark the main turn ([41ba1270f](https://github.com/debuglebowski/slayzone/commit/41ba1270f))
- **chat:** Preserve request ownership ([622b59e23](https://github.com/debuglebowski/slayzone/commit/622b59e23))
- **chat:** Content erasure without a blocking VACUUM ([713504540](https://github.com/debuglebowski/slayzone/commit/713504540))
- **chat:** Isolate interrupted compaction cleanup ([ada422e40](https://github.com/debuglebowski/slayzone/commit/ada422e40))
- **chat:** Retain owned export reader lifetimes ([8e10c81b6](https://github.com/debuglebowski/slayzone/commit/8e10c81b6))
- **chat:** Own online stores off main ([2d978da77](https://github.com/debuglebowski/slayzone/commit/2d978da77))
- **chat:** Publish staged artifacts in owner ([e79923c3c](https://github.com/debuglebowski/slayzone/commit/e79923c3c))
- **chat:** Recover failed store swaps ([7a29f1440](https://github.com/debuglebowski/slayzone/commit/7a29f1440))
- **artifacts:** Pin download generations ([b67ccc1f6](https://github.com/debuglebowski/slayzone/commit/b67ccc1f6))
- **chat:** Serialize archive erasure lifetimes ([6d0165d7f](https://github.com/debuglebowski/slayzone/commit/6d0165d7f))
- **chat:** Keep provider control lanes live ([6f7b7aacd](https://github.com/debuglebowski/slayzone/commit/6f7b7aacd))
- **computer:** Preserve retried file watches ([6f3cc151b](https://github.com/debuglebowski/slayzone/commit/6f3cc151b))
- **watcher:** Recover failed shared streams ([a2a928733](https://github.com/debuglebowski/slayzone/commit/a2a928733))
- **chat:** Preserve causal public controls ([9ff831c4f](https://github.com/debuglebowski/slayzone/commit/9ff831c4f))
- **chat:** Bound control leases and allow escalation ([5452c02f7](https://github.com/debuglebowski/slayzone/commit/5452c02f7))
- **chat:** Retain streamed blocks after stop ([92dbb1414](https://github.com/debuglebowski/slayzone/commit/92dbb1414))
- **chat:** Archive fault discard waits for queued archive work ([aa4250282](https://github.com/debuglebowski/slayzone/commit/aa4250282))
- **chat:** Discard clears a symlinked archive entry ([fd51b9fd9](https://github.com/debuglebowski/slayzone/commit/fd51b9fd9))
- **chat:** Register a write's turn after earlier spooled output ([63ea0ed42](https://github.com/debuglebowski/slayzone/commit/63ea0ed42))
- **chat:** Earlier spooled output can't confirm a newer write ([3e4da8e61](https://github.com/debuglebowski/slayzone/commit/3e4da8e61))
- **chat:** A deferred turn start keeps a later Stop's flags ([455e51fe6](https://github.com/debuglebowski/slayzone/commit/455e51fe6))
- **chat:** Only decided stops survive a deferred turn start ([82079a062](https://github.com/debuglebowski/slayzone/commit/82079a062))
- **chat:** Background prompt answer doesn't resume closed main turn ([1cf622df4](https://github.com/debuglebowski/slayzone/commit/1cf622df4))
- **computer:** Pty.write refusal diagnostic; item-8 audit (S7) ([125abc233](https://github.com/debuglebowski/slayzone/commit/125abc233))
- **computer:** Advertise runtime-owned read support ([9435a348e](https://github.com/debuglebowski/slayzone/commit/9435a348e))
- **worktrees:** Bound spool writes and stale paging ([2a077ccf0](https://github.com/debuglebowski/slayzone/commit/2a077ccf0))
- **chat:** Own and drain durable upload staging ([d43d19cbc](https://github.com/debuglebowski/slayzone/commit/d43d19cbc))
- **api:** Verify final range before streaming bytes ([38f4b84b3](https://github.com/debuglebowski/slayzone/commit/38f4b84b3))
- **api:** Yield fallback reads and unwind downloads ([c757ec42b](https://github.com/debuglebowski/slayzone/commit/c757ec42b))
- **worktrees:** Refresh loaders after tab return ([7eb3c6e22](https://github.com/debuglebowski/slayzone/commit/7eb3c6e22))
- **diff:** Track each virtual list origin ([350a02072](https://github.com/debuglebowski/slayzone/commit/350a02072))
- **diff:** Observe fallback scroll ancestors ([a2606ad3d](https://github.com/debuglebowski/slayzone/commit/a2606ad3d))
- **chat:** Connect public staged publication ([242df2560](https://github.com/debuglebowski/slayzone/commit/242df2560))
- **chat:** Retire owners after failed startup ([8fea057f3](https://github.com/debuglebowski/slayzone/commit/8fea057f3))
- **hub:** Default chat control cleanup escapes aborted caller ([914ba60ad](https://github.com/debuglebowski/slayzone/commit/914ba60ad))
- **hub:** Artifact write omits empty source keys ([e5b0c1e41](https://github.com/debuglebowski/slayzone/commit/e5b0c1e41))
- **git:** Paged diffs keep every file and recover from failures ([b85a98213](https://github.com/debuglebowski/slayzone/commit/b85a98213))
- **hub:** Only explicit callers cancel computer requests; retry changed ranges ([78e655dcd](https://github.com/debuglebowski/slayzone/commit/78e655dcd))
- **chat:** Refused publications release their lease; ranges reuse ref hash ([b03ea5bbf](https://github.com/debuglebowski/slayzone/commit/b03ea5bbf))
- **git:** Index-aware fingerprints; failed diffs recover and show retry ([2d8a1ef8f](https://github.com/debuglebowski/slayzone/commit/2d8a1ef8f))
- **hub:** Ranged reads of a moving version ref stay on one version ([9f8c09ac2](https://github.com/debuglebowski/slayzone/commit/9f8c09ac2))
- **git:** Batched diff retry, one backoff recovery timer ([e646d770f](https://github.com/debuglebowski/slayzone/commit/e646d770f))
- **chat:** Bound Claude executions by command_lifecycle ([8bd564985](https://github.com/debuglebowski/slayzone/commit/8bd564985))
- **chat:** Correlate Codex turns by userMessage clientId ([364184da4](https://github.com/debuglebowski/slayzone/commit/364184da4))
- **ci:** Linux-red export/browser tests — inode reuse, crashpad hang, Electron sandbox, host-paths ([9638c8132](https://github.com/debuglebowski/slayzone/commit/9638c8132))
- **diagnostics:** Don't log ResizeObserver loop notice as window error ([b03ec1353](https://github.com/debuglebowski/slayzone/commit/b03ec1353))
- **terminal:** Keep panes mounted on split/unsplit ([2fc3e3f1e](https://github.com/debuglebowski/slayzone/commit/2fc3e3f1e))
- **terminal:** Keep visited tab groups mounted on group switch ([f888abbe7](https://github.com/debuglebowski/slayzone/commit/f888abbe7))
- **export:** Crashed renderer held by core dump; print waits for child frames ([80abeaefb](https://github.com/debuglebowski/slayzone/commit/80abeaefb))
- **computer:** Connector exits when its session-host link drops ([5fe500829](https://github.com/debuglebowski/slayzone/commit/5fe500829))

### 💅 Refactors

- **chat:** Add lifecycle shadow model ([d4bb64871](https://github.com/debuglebowski/slayzone/commit/d4bb64871))
- **chat:** Prepare worker durability fences ([c2a7f7ea9](https://github.com/debuglebowski/slayzone/commit/c2a7f7ea9))
- **chat:** Add isolated SQLite owner worker ([eaaa23431](https://github.com/debuglebowski/slayzone/commit/eaaa23431))
- **chat:** Publish events after storage commits ([382db00f4](https://github.com/debuglebowski/slayzone/commit/382db00f4))
- **artifacts:** Prepare files asynchronously ([8edbd964c](https://github.com/debuglebowski/slayzone/commit/8edbd964c))
- **chat:** Own offline erasure in worker ([52d580a0e](https://github.com/debuglebowski/slayzone/commit/52d580a0e))
- **computer:** Await scope authority ([5a5930d0f](https://github.com/debuglebowski/slayzone/commit/5a5930d0f))
- **computer:** Export buildComputer; historical test reuses it ([8c1e77452](https://github.com/debuglebowski/slayzone/commit/8c1e77452))

### 🏡 Chore

- **nix:** Update sources to 0.40.0 ([5f75afb5f](https://github.com/debuglebowski/slayzone/commit/5f75afb5f))
- Merge main (29c7a7e9c) into feat/client-side-export ([c892297d5](https://github.com/debuglebowski/slayzone/commit/c892297d5))
- **skills:** Allow pnpm skills from @trpc packages ([a8bad263e](https://github.com/debuglebowski/slayzone/commit/a8bad263e))
- **test:** Cap test:unit workers at half the cores; test:unit:fast uncapped ([657556b75](https://github.com/debuglebowski/slayzone/commit/657556b75))

### ✅ Tests

- **migrations:** V0.40.0 persona ([29c7a7e9c](https://github.com/debuglebowski/slayzone/commit/29c7a7e9c))
- **task:** Correct workspace path probe test comment ([cdb623e19](https://github.com/debuglebowski/slayzone/commit/cdb623e19))
- **api:** Cover merged terminal ownership routes ([0e40e6e04](https://github.com/debuglebowski/slayzone/commit/0e40e6e04))
- **computer:** Await native watcher readiness ([3256e5b64](https://github.com/debuglebowski/slayzone/commit/3256e5b64))
- **chat:** Verify composed storage acceptance ([c852dd743](https://github.com/debuglebowski/slayzone/commit/c852dd743))
- **chat:** Measure metadata on canonical owner ([8de94635f](https://github.com/debuglebowski/slayzone/commit/8de94635f))
- **chat:** Observe all native metadata work ([730fac2b6](https://github.com/debuglebowski/slayzone/commit/730fac2b6))
- **computer:** Native proof timeouts cover child budgets ([4bbe137ee](https://github.com/debuglebowski/slayzone/commit/4bbe137ee))
- **chat:** Background-child readiness waits for publication settle ([d4d01fa9d](https://github.com/debuglebowski/slayzone/commit/d4d01fa9d))
- **computer:** Network-controls fixture uses unique turn ids ([fec12a125](https://github.com/debuglebowski/slayzone/commit/fec12a125))
- **hub:** Build historical candidate from source; await async admission ([dafafd062](https://github.com/debuglebowski/slayzone/commit/dafafd062))
- **worktrees:** Match lazy folder button ([5548d5601](https://github.com/debuglebowski/slayzone/commit/5548d5601))
- **api:** Cover streamed artifact ranges ([5edd237c4](https://github.com/debuglebowski/slayzone/commit/5edd237c4))
- **chat:** Verify async archive ownership ([409002892](https://github.com/debuglebowski/slayzone/commit/409002892))
- **hub:** Reset control test holds its queued row deterministically ([f1628384e](https://github.com/debuglebowski/slayzone/commit/f1628384e))
- **e2e:** Move-spec project folders under ~/.slz-e2e, removed after run ([de7082390](https://github.com/debuglebowski/slayzone/commit/de7082390))

### ❤️ Contributors

- Debuglebowski
- Ubuntu

## v0.40.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.39.0...v0.40.0)

### 🚀 Enhancements

- **computers:** Replace a re-enrolled computer's offline predecessor ([7d9e405ec](https://github.com/debuglebowski/slayzone/commit/7d9e405ec))
- **computer:** Computer.log with agent start wait times ([de2a0a9e1](https://github.com/debuglebowski/slayzone/commit/de2a0a9e1))
- **tasks:** Move to project via confirm dialog; subtasks + tags follow ([4400c8e57](https://github.com/debuglebowski/slayzone/commit/4400c8e57))
- **tasks:** Agent sessions follow a task moved to another project ([2fdab4ec8](https://github.com/debuglebowski/slayzone/commit/2fdab4ec8))
- **tasks:** Cross-hub move journal, lock and step engine (slice 3a) ([9aba82fe1](https://github.com/debuglebowski/slayzone/commit/9aba82fe1))
- **tasks:** Cross-hub move carries the task rows (slice 3b) ([3e8463e7c](https://github.com/debuglebowski/slayzone/commit/3e8463e7c))
- **tasks:** Cross-hub move copies artifact files (slice 3c) ([08bcb8962](https://github.com/debuglebowski/slayzone/commit/08bcb8962))
- **tasks:** Blockers split by a cross-hub move become remote links (slice 3d) ([f8a1f5278](https://github.com/debuglebowski/slayzone/commit/f8a1f5278))
- **tasks:** Move tasks to another hub from the board (slice 3e) ([2a7d13672](https://github.com/debuglebowski/slayzone/commit/2a7d13672))
- **chat-runtime:** A computer hands out a task's sessions for a move (slice 4a) ([b980bc136](https://github.com/debuglebowski/slayzone/commit/b980bc136))
- **tasks:** A moved task's chats go with it to the other hub (slice 4b) ([b16ba5768](https://github.com/debuglebowski/slayzone/commit/b16ba5768))
- **tasks:** Claude transcripts and scrollback move with a task's chats (slice 4a-2) ([3c8e3bd45](https://github.com/debuglebowski/slayzone/commit/3c8e3bd45))
- **tasks:** The sessions a move carried are forgotten where they were left (slice 4d) ([5a82036a2](https://github.com/debuglebowski/slayzone/commit/5a82036a2))
- **tasks:** A task's sessions follow it to a project on another computer (slice 4c) ([673189f20](https://github.com/debuglebowski/slayzone/commit/673189f20))
- **tasks:** Codex chat sessions follow a task too (slice 4a-3) ([747d69931](https://github.com/debuglebowski/slayzone/commit/747d69931))
- **tasks:** A move can go on without its sessions; legacy chats migrate before export ([8af31ba1a](https://github.com/debuglebowski/slayzone/commit/8af31ba1a))
- **chat:** Image Read hover preview + full-size lightbox ([f2c72b99d](https://github.com/debuglebowski/slayzone/commit/f2c72b99d))
- **chat:** Render Codex file-citation directives as chips ([1194658eb](https://github.com/debuglebowski/slayzone/commit/1194658eb))
- **tasks:** Duplicate task as fresh follow-up ([9233282b0](https://github.com/debuglebowski/slayzone/commit/9233282b0))
- **projects:** Move a whole project to another hub ([38d9d06fd](https://github.com/debuglebowski/slayzone/commit/38d9d06fd))

### 🩹 Fixes

- **release:** Linux build runs in a prebuilt image, no apt at release time ([c088b62f4](https://github.com/debuglebowski/slayzone/commit/c088b62f4))
- **tasks:** Completion stops every agent; CLI refuses mid-reply w/o --force ([2c7f88e64](https://github.com/debuglebowski/slayzone/commit/2c7f88e64))
- **worktrees:** Git diff store calls in each panel's own scope ([e592643bf](https://github.com/debuglebowski/slayzone/commit/e592643bf))
- **computers:** Replace dialog says shared access is not carried over ([3f07fc09f](https://github.com/debuglebowski/slayzone/commit/3f07fc09f))
- **federation:** Shell calls for another hub's project go to that hub ([75d3f3400](https://github.com/debuglebowski/slayzone/commit/75d3f3400))
- **chat:** Hub restarts running chat agents at boot ([3e0b3ad0d](https://github.com/debuglebowski/slayzone/commit/3e0b3ad0d))
- **chat:** Cut per-tab requests on restore ([00c8ec481](https://github.com/debuglebowski/slayzone/commit/00c8ec481))
- **hub:** Unknown task/project in a request → NOT_FOUND, not default computer ([ce3ed2d74](https://github.com/debuglebowski/slayzone/commit/ce3ed2d74))
- **scopes:** Task.moveToProject + movePreview need the tasks scope ([cb0736381](https://github.com/debuglebowski/slayzone/commit/cb0736381))
- **chat:** One answer for removed computers; task paths judged once ([fa34a97f6](https://github.com/debuglebowski/slayzone/commit/fa34a97f6))
- **tasks:** A task leaving a hub is not erased on its computers ([10b42b2c8](https://github.com/debuglebowski/slayzone/commit/10b42b2c8))
- **tasks:** A task moving back takes up its chats again ([3ebff0df6](https://github.com/debuglebowski/slayzone/commit/3ebff0df6))
- **markdown:** Underline only hovered link, not all links in message ([8812e96f3](https://github.com/debuglebowski/slayzone/commit/8812e96f3))
- Resolve E2E regressions and test races ([e4ddc8073](https://github.com/debuglebowski/slayzone/commit/e4ddc8073))

### 📖 Documentation

- **skills:** Commit-and-done passes --force to slay tasks done ([5b7de68c1](https://github.com/debuglebowski/slayzone/commit/5b7de68c1))

### 🏡 Chore

- **nix:** Update sources to 0.39.0 ([76878d10b](https://github.com/debuglebowski/slayzone/commit/76878d10b))

### ✅ Tests

- **migrations:** V0.39.0 persona ([5d93bd26a](https://github.com/debuglebowski/slayzone/commit/5d93bd26a))
- **migrations:** Re-record persona expected outputs at 0.39.0 ([50ae396ed](https://github.com/debuglebowski/slayzone/commit/50ae396ed))
- **e2e:** Git diff panels in two projects, one renderer load ([ab5bcfdc1](https://github.com/debuglebowski/slayzone/commit/ab5bcfdc1))
- **e2e:** 140 opens git panel by toggle state, retried ([7a228e476](https://github.com/debuglebowski/slayzone/commit/7a228e476))
- **e2e:** 112 bulk delete expects permanent erasure, no undo ([c8029aba5](https://github.com/debuglebowski/slayzone/commit/c8029aba5))
- **migrations:** Confirm computer replacement ([f5bff392e](https://github.com/debuglebowski/slayzone/commit/f5bff392e))
- **e2e:** 140 waits for the opened task's page before clicking Git ([ffdf0ed42](https://github.com/debuglebowski/slayzone/commit/ffdf0ed42))
- **computer:** Pty-remote-integration runs the computer shell as /bin/sh ([04dd7b5a2](https://github.com/debuglebowski/slayzone/commit/04dd7b5a2))
- **tasks:** E2e for pause, cancel, quit mid-move and what a move carries ([706c5f9e6](https://github.com/debuglebowski/slayzone/commit/706c5f9e6))
- **agent-hooks:** Task/server mocks export projectMovingSql ([9acf9aa2c](https://github.com/debuglebowski/slayzone/commit/9acf9aa2c))

### 🎨 Styles

- **migrations:** Biome format p11 persona facts ([712e76fcd](https://github.com/debuglebowski/slayzone/commit/712e76fcd))

### ❤️ Contributors

- Debuglebowski

## v0.39.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.38.0...v0.39.0)

### 🚀 Enhancements

- **computer:** Detect pty output on computer when hub asks ([defaa012a](https://github.com/debuglebowski/slayzone/commit/defaa012a))
- **terminal:** Hub mirrors computer-detected pty state ([45330cf98](https://github.com/debuglebowski/slayzone/commit/45330cf98))
- **computer:** Conversation-id disk detection on computer ([dc2127656](https://github.com/debuglebowski/slayzone/commit/dc2127656))
- **computer:** Run pty output pipeline on computer ([598858842](https://github.com/debuglebowski/slayzone/commit/598858842))
- **computer:** Stale-resume exit checks on computer ([c5aadda71](https://github.com/debuglebowski/slayzone/commit/c5aadda71))
- **computer:** Keep one pty scrollback across recovery respawn ([fd6effb34](https://github.com/debuglebowski/slayzone/commit/fd6effb34))
- **terminal:** Computer ring buffer is the only pty buffer ([82e4c7737](https://github.com/debuglebowski/slayzone/commit/82e4c7737))
- **terminal:** Explicit computer-offline terminal state ([9a1485904](https://github.com/debuglebowski/slayzone/commit/9a1485904))
- **mobile:** Computer-offline terminal state ([b1adfcf6a](https://github.com/debuglebowski/slayzone/commit/b1adfcf6a))
- **computer:** Process stats, title and group sweep on computer ([a0f776484](https://github.com/debuglebowski/slayzone/commit/a0f776484))
- **processes:** Run background processes on the project's computer ([f3e40ca36](https://github.com/debuglebowski/slayzone/commit/f3e40ca36))
- **processes:** Start waiting processes and adopt kept runs when a computer connects ([777678e19](https://github.com/debuglebowski/slayzone/commit/777678e19))
- **computer:** Generic git panel op handler ([574be9e4f](https://github.com/debuglebowski/slayzone/commit/574be9e4f))
- **worktrees:** Git watcher runs on computer ([486c16a69](https://github.com/debuglebowski/slayzone/commit/486c16a69))
- **worktrees:** PR ops via computer gh ([14fd4c245](https://github.com/debuglebowski/slayzone/commit/14fd4c245))
- **computer:** One-shot exec.run ([e01f912d5](https://github.com/debuglebowski/slayzone/commit/e01f912d5))
- **automations:** Run shell actions on task's computer ([6143ac3f4](https://github.com/debuglebowski/slayzone/commit/6143ac3f4))
- **computer:** Agent config file handler ([2169d870a](https://github.com/debuglebowski/slayzone/commit/2169d870a))
- **ai-config:** Edit project and computer config on its computer ([26afd9527](https://github.com/debuglebowski/slayzone/commit/26afd9527))
- **worktrees:** Conflict analysis agent runs on caller's computer ([2f5c308eb](https://github.com/debuglebowski/slayzone/commit/2f5c308eb))
- **computer:** Parse agent usage logs on computer ([6b981c350](https://github.com/debuglebowski/slayzone/commit/6b981c350))
- **usage-analytics:** Aggregate usage reported by computers ([7466bb420](https://github.com/debuglebowski/slayzone/commit/7466bb420))
- **test-panel:** Scan test files on computer ([932bdadc1](https://github.com/debuglebowski/slayzone/commit/932bdadc1))
- **cli:** Slay tasks update --agent — switch agent mode via hub op ([56368d076](https://github.com/debuglebowski/slayzone/commit/56368d076))
- **sidebar:** Startup card counts what's left, incl. chats + terminals ([a41049e60](https://github.com/debuglebowski/slayzone/commit/a41049e60))
- **computer-transport:** Direct-link grant frames, protocol v8 ([2d464215c](https://github.com/debuglebowski/slayzone/commit/2d464215c))
- **computer:** Direct-link grant store + direct.* handlers ([cfb2c5f2f](https://github.com/debuglebowski/slayzone/commit/cfb2c5f2f))
- **computer:** Direct-link listen/public address config ([0e098f73a](https://github.com/debuglebowski/slayzone/commit/0e098f73a))
- **hub:** Issue direct-link capabilities ([21d2746d1](https://github.com/debuglebowski/slayzone/commit/21d2746d1))
- **hub:** Revoke direct-link grants ([ce2645900](https://github.com/debuglebowski/slayzone/commit/ce2645900))
- **computer:** Direct-link listener with flood limits ([516df2c22](https://github.com/debuglebowski/slayzone/commit/516df2c22))
- **computer:** Direct pty output and backfill ([8db8fe5d3](https://github.com/debuglebowski/slayzone/commit/8db8fe5d3))
- **cli:** Slay agent start — wake agent w/o message ([2b48e040e](https://github.com/debuglebowski/slayzone/commit/2b48e040e))
- **terminal:** Direct pty input keeps hub input effects ([a4202f042](https://github.com/debuglebowski/slayzone/commit/a4202f042))
- **transport:** Direct-link client manager ([a3d0bb009](https://github.com/debuglebowski/slayzone/commit/a3d0bb009))
- **app:** Direct-link CSP sources + main-side probe ([6e131919d](https://github.com/debuglebowski/slayzone/commit/6e131919d))
- **terminal:** Desktop terminals connect directly to computer ([eaf5f932c](https://github.com/debuglebowski/slayzone/commit/eaf5f932c))
- **terminal:** Hub relays only sessions not on the direct link ([bb619d88c](https://github.com/debuglebowski/slayzone/commit/bb619d88c))
- **mobile:** Terminals connect directly to computer ([0cbf4bad9](https://github.com/debuglebowski/slayzone/commit/0cbf4bad9))
- **computer:** Direct chat reads and events ([f74fc0a5c](https://github.com/debuglebowski/slayzone/commit/f74fc0a5c))
- **computer:** Direct chat commands ([2183af475](https://github.com/debuglebowski/slayzone/commit/2183af475))
- **chat:** Clients stream chat directly from computer ([5a46cce61](https://github.com/debuglebowski/slayzone/commit/5a46cce61))
- **chat:** Hub receives chat events only while relaying ([b3bf73b79](https://github.com/debuglebowski/slayzone/commit/b3bf73b79))
- **diagnostics:** Show direct-link path ([4ee3040c8](https://github.com/debuglebowski/slayzone/commit/4ee3040c8))
- **computer-transport:** WebRTC signaling frames (M5 it.1) ([7c28f8093](https://github.com/debuglebowski/slayzone/commit/7c28f8093))
- **transport:** TRPC over a WebRTC data channel (M5 it.2) ([bb01d5a78](https://github.com/debuglebowski/slayzone/commit/bb01d5a78))
- **computer:** Answer WebRTC direct-link offers (M5 it.4) ([c5682dd88](https://github.com/debuglebowski/slayzone/commit/c5682dd88))
- **hub:** Broker WebRTC direct links (M5 it.5) ([f2feacce1](https://github.com/debuglebowski/slayzone/commit/f2feacce1))
- **transport:** WebRTC path in the direct-link manager (M5 it.6) ([d2c04c118](https://github.com/debuglebowski/slayzone/commit/d2c04c118))
- **app:** Desktop direct link over WebRTC (M5 it.7) ([7c4027b86](https://github.com/debuglebowski/slayzone/commit/7c4027b86))
- **mobile:** Direct link over WebRTC (M5 it.8) ([df4dff9b5](https://github.com/debuglebowski/slayzone/commit/df4dff9b5))
- **diagnostics:** Show direct-link transport (M5 it.9) ([fd10a2f88](https://github.com/debuglebowski/slayzone/commit/fd10a2f88))
- **hubs:** App-wide banner per hub with a connection issue ([5caecd2ea](https://github.com/debuglebowski/slayzone/commit/5caecd2ea))
- **chat:** Close and reopen answer threads ([accbfb63a](https://github.com/debuglebowski/slayzone/commit/accbfb63a))
- **terminal:** Restore task terminal output after a restart ([1f7f4baf8](https://github.com/debuglebowski/slayzone/commit/1f7f4baf8))
- **mobile:** Temporary tasks from the board's ＋ ([2831d3267](https://github.com/debuglebowski/slayzone/commit/2831d3267))
- **hub:** Generic OIDC sign-in + IdP-role mode (shared contract) ([16d8f4b03](https://github.com/debuglebowski/slayzone/commit/16d8f4b03))
- Erase user content across owned stores ([76700b05f](https://github.com/debuglebowski/slayzone/commit/76700b05f))

### 🔥 Performance

- **terminal:** Relay pty output only while watched ([196bef8e8](https://github.com/debuglebowski/slayzone/commit/196bef8e8))
- **api:** Tree access checks reuse each root's ancestry (N5) ([a01613c80](https://github.com/debuglebowski/slayzone/commit/a01613c80))
- **hub:** Chat relay watch tells each computer only its tabs ([73efe7d03](https://github.com/debuglebowski/slayzone/commit/73efe7d03))
- **computer:** Load node-datachannel on first offer, not before dialing ([d18718f67](https://github.com/debuglebowski/slayzone/commit/d18718f67))
- Hub and computer spawn git by absolute path, cached per PATH ([e4c43b907](https://github.com/debuglebowski/slayzone/commit/e4c43b907))

### 🩹 Fixes

- **ai-config:** Refuse hub-disk config edits when hub processes off ([1bf3eaaa2](https://github.com/debuglebowski/slayzone/commit/1bf3eaaa2))
- **terminal:** Replay computer-detected state after reconnect ([7d37e86b3](https://github.com/debuglebowski/slayzone/commit/7d37e86b3))
- **app:** Refetch computer-backed views when a computer connects ([d3ae4ee75](https://github.com/debuglebowski/slayzone/commit/d3ae4ee75))
- **db-migrations:** V192 tolerates a schema without the old parse table ([67deac1d6](https://github.com/debuglebowski/slayzone/commit/67deac1d6))
- Pnpm lint green for this branch ([0068df142](https://github.com/debuglebowski/slayzone/commit/0068df142))
- **terminal:** PtyProvider compiles under React Compiler again ([97bd92500](https://github.com/debuglebowski/slayzone/commit/97bd92500))
- **chat,diagnostics:** Pnpm lint green for direct link ([9e85a359a](https://github.com/debuglebowski/slayzone/commit/9e85a359a))
- **mobile:** Terminal keyboard dismiss + scroll full-screen agents ([b324f64af](https://github.com/debuglebowski/slayzone/commit/b324f64af))
- **api:** Resolve project refs by unique id prefix ([9b864fc7b](https://github.com/debuglebowski/slayzone/commit/9b864fc7b))
- **transport:** Route desktop-host calls from remote hubs to local hub ([14c637254](https://github.com/debuglebowski/slayzone/commit/14c637254))
- **processes:** Stop/restart wait for the computer to end the tree (H1) ([2ec7acb2d](https://github.com/debuglebowski/slayzone/commit/2ec7acb2d))
- **hub:** Explicit timeouts for computer requests, no 30 s default (H2) ([a5a22eb79](https://github.com/debuglebowski/slayzone/commit/a5a22eb79))
- **usage-analytics:** Local computer adopts the hub's old usage cursors (H3) ([d80f572d4](https://github.com/debuglebowski/slayzone/commit/d80f572d4))
- **api:** Owner-check a git op's computer target (H4) ([bf7bd3559](https://github.com/debuglebowski/slayzone/commit/bf7bd3559))
- **app:** Refetch file editor, workspace and probes when a computer connects (M1) ([d4fb219b2](https://github.com/debuglebowski/slayzone/commit/d4fb219b2))
- **file-editor:** Restart refused watch subscriptions when a computer connects (M2) ([dcd90e3c5](https://github.com/debuglebowski/slayzone/commit/dcd90e3c5))
- **computer:** Keep a pty.relay change made while a spawn waits (M4) ([8478c08b8](https://github.com/debuglebowski/slayzone/commit/8478c08b8))
- **chat-runtime:** Legacy session election reads v195's tab computers (M5) ([3a4c380cd](https://github.com/debuglebowski/slayzone/commit/3a4c380cd))
- **usage-analytics:** Page usage.collect under an 8 MiB budget (R1) ([830f8aa6f](https://github.com/debuglebowski/slayzone/commit/830f8aa6f))
- **computer-transport:** "update pending" instead of method-not-found (R2) ([27df82ba9](https://github.com/debuglebowski/slayzone/commit/27df82ba9))
- **computer:** Tree termination probes the group with signal 0, not pgrep (R3) ([e129aa686](https://github.com/debuglebowski/slayzone/commit/e129aa686))
- **processes:** A reconnect no longer kills runs adopted after a hub restart (R4) ([f3067c2ba](https://github.com/debuglebowski/slayzone/commit/f3067c2ba))
- **processes:** No restart while the old tree survives (R5) ([8e4308bc8](https://github.com/debuglebowski/slayzone/commit/8e4308bc8))
- **computer-transport:** Explicit timeouts for task worktree steps (R6) ([77fb4e4a1](https://github.com/debuglebowski/slayzone/commit/77fb4e4a1))
- **hub:** Git-op gate admits the hub's own background reads (R7) ([bb71b1130](https://github.com/debuglebowski/slayzone/commit/bb71b1130))
- **terminal:** Reconnect catch-up writes each chunk once, in order (R8) ([910c14608](https://github.com/debuglebowski/slayzone/commit/910c14608))
- **app:** Boot-window watches retry on connect, including late refusals (R9) ([f1b787675](https://github.com/debuglebowski/slayzone/commit/f1b787675))
- **computer:** Close git watches when the hub disconnects (R9) ([60b4a75ba](https://github.com/debuglebowski/slayzone/commit/60b4a75ba))
- **computer:** The path jail follows dangling symlinks (R9) ([82e38639d](https://github.com/debuglebowski/slayzone/commit/82e38639d))
- **computer:** Load node-pty at the first terminal spawn, not at import (R9) ([e9e89409c](https://github.com/debuglebowski/slayzone/commit/e9e89409c))
- **worktrees:** Conflict AI runs by argv on the computer, no hub shell line (R9) ([1dcf1d8a4](https://github.com/debuglebowski/slayzone/commit/1dcf1d8a4))
- **worktrees:** Path routing understands Windows separators (R9) ([d8450b985](https://github.com/debuglebowski/slayzone/commit/d8450b985))
- **computer-transport:** Bound the strings a computer reports (R9) ([910aa06fa](https://github.com/debuglebowski/slayzone/commit/910aa06fa))
- **terminal:** Catch-up output survives a tab switch (F1) ([fad43f517](https://github.com/debuglebowski/slayzone/commit/fad43f517))
- **hub:** Git ops check the caller AND the task's computer, path normalized first (F2) ([4c7f8a732](https://github.com/debuglebowski/slayzone/commit/4c7f8a732))
- **computer:** Path jail resolves links as the kernel does; writes refuse a swapped link (F3) ([203027fd5](https://github.com/debuglebowski/slayzone/commit/203027fd5))
- **computer-transport:** Map the real -32001 unimplemented answer to update-pending (F4) ([88cda0780](https://github.com/debuglebowski/slayzone/commit/88cda0780))
- **processes:** Start honours the old-run-survives refusal too (F5) ([e8ab9cd60](https://github.com/debuglebowski/slayzone/commit/e8ab9cd60))
- **computer:** Windows argv runs resolve .cmd first, run via cmd, prompt by stdin (F6) ([ca5263f20](https://github.com/debuglebowski/slayzone/commit/ca5263f20))
- **computer:** Path jail splits on backslash only on Windows (F3) ([397ae56a2](https://github.com/debuglebowski/slayzone/commit/397ae56a2))
- **computer:** One path jail for every fs, git and agent-config path (G1, G4) ([ff5085225](https://github.com/debuglebowski/slayzone/commit/ff5085225))
- **hub:** One owner check at the gateway for every computer request (G2, G5) ([9d28075af](https://github.com/debuglebowski/slayzone/commit/9d28075af))
- **processes:** An offline computer's kept run is not a survivor (G3) ([436ed997d](https://github.com/debuglebowski/slayzone/commit/436ed997d))
- **computer:** A git file op naming the repo itself is not widened to . (G1) ([90a0d7b1d](https://github.com/debuglebowski/slayzone/commit/90a0d7b1d))
- **computer:** Answer terminal state queries from a screen mirror (K4 merge) ([30e0cd4e8](https://github.com/debuglebowski/slayzone/commit/30e0cd4e8))
- One canonical path key for the owner check and the jail (K1, K2) ([e478fc4e3](https://github.com/debuglebowski/slayzone/commit/e478fc4e3))
- **computers:** IssueDirectLink target is a computer target (H2) ([ae84e3d97](https://github.com/debuglebowski/slayzone/commit/ae84e3d97))
- **hub:** Direct-link revocations run as the hub, real audit outcome (H3) ([7909b73e6](https://github.com/debuglebowski/slayzone/commit/7909b73e6))
- **computer:** Copy ignored files asynchronously, yielding to the event loop (K3) ([a03da9596](https://github.com/debuglebowski/slayzone/commit/a03da9596))
- **api:** Slay chat follow watches its tab, reads back summary-only events (H1) ([3ee87c0e3](https://github.com/debuglebowski/slayzone/commit/3ee87c0e3))
- **processes:** No "Start anyway" over an offline computer's kept run (K5) ([578443be5](https://github.com/debuglebowski/slayzone/commit/578443be5))
- **chat:** Hub to direct switch is make-before-break (M1) ([62e06fd57](https://github.com/debuglebowski/slayzone/commit/62e06fd57))
- **processes:** The stats poll runs as the hub, not the first spawner (K6) ([65d56587f](https://github.com/debuglebowski/slayzone/commit/65d56587f))
- **trpc:** A subscription's body runs as its caller (K7) ([9bfa38d5a](https://github.com/debuglebowski/slayzone/commit/9bfa38d5a))
- **computer:** File search and readDir never reach through a link out of the jail (K8) ([7c722902d](https://github.com/debuglebowski/slayzone/commit/7c722902d))
- **terminal:** Direct socket keepalive, keystroke deadlines (M2) ([cbb8b050b](https://github.com/debuglebowski/slayzone/commit/cbb8b050b))
- **transport:** Concurrent direct acquires share one socket (M3) ([349820f64](https://github.com/debuglebowski/slayzone/commit/349820f64))
- **processes:** Ended runs are not re-adopted; every revoke frees kept runs (K9) ([86133fe57](https://github.com/debuglebowski/slayzone/commit/86133fe57))
- **computer:** A link from one allowed root into another is followed (K9) ([9b8173a4f](https://github.com/debuglebowski/slayzone/commit/9b8173a4f))
- **computer:** Newest direct grant wins; leases release their target (M4) ([9ec493a72](https://github.com/debuglebowski/slayzone/commit/9ec493a72))
- Main's tests after its v194 and join-token change; reply mirror on its own entry ([e1bd190f2](https://github.com/debuglebowski/slayzone/commit/e1bd190f2))
- **api:** IssueDirectLink needs target.taskId (H2 follow-up) ([acae393ad](https://github.com/debuglebowski/slayzone/commit/acae393ad))
- **db:** Guard v194 for chat-runtime skeleton fixtures ([0450374fe](https://github.com/debuglebowski/slayzone/commit/0450374fe))
- **trpc:** Rebuild a subscription's observable without the observable subpath (K7) ([e55a2b4e1](https://github.com/debuglebowski/slayzone/commit/e55a2b4e1))
- **terminal:** Load the graphemes addon with the Buffer pool off ([8d9bbae6e](https://github.com/debuglebowski/slayzone/commit/8d9bbae6e))
- **terminal:** The Buffer pool guards are modules, not scripts ([36698beec](https://github.com/debuglebowski/slayzone/commit/36698beec))
- **terminal:** Graphemes addon decodes from its own byte range ([67e0b5ad6](https://github.com/debuglebowski/slayzone/commit/67e0b5ad6))
- **terminal:** Rely on main's graphemes patch, drop the Buffer pool guard (L1) ([6cac65c02](https://github.com/debuglebowski/slayzone/commit/6cac65c02))
- **computer:** Make a copied link's folder first (L5) ([d4144e58e](https://github.com/debuglebowski/slayzone/commit/d4144e58e))
- **hub:** A disabled computer refuses exec.run and new worktrees (L4) ([4659c9de8](https://github.com/debuglebowski/slayzone/commit/4659c9de8))
- **terminal:** Relay requests run as the hub; a failed one is asked again (L2) ([f513aab4e](https://github.com/debuglebowski/slayzone/commit/f513aab4e))
- **api:** Case folding is the computer's, never the hub disk's (L3) ([e74805491](https://github.com/debuglebowski/slayzone/commit/e74805491))
- **api:** Hub path aliases resolve before the owner check (L6) ([c7bbdb2fc](https://github.com/debuglebowski/slayzone/commit/c7bbdb2fc))
- **computer:** Connector-mode computers advertise their direct link ([58ab7f2df](https://github.com/debuglebowski/slayzone/commit/58ab7f2df))
- **mobile:** Non-empty close in the react-native-webrtc jest stand-in ([a13d1ff2a](https://github.com/debuglebowski/slayzone/commit/a13d1ff2a))
- **api:** Refuse /dev /proc /sys /.vol paths; dir walk needs a root (N1) ([10de34f56](https://github.com/debuglebowski/slayzone/commit/10de34f56))
- **api:** Hub-local path procedures need the caller's root (N1) ([84a9913a5](https://github.com/debuglebowski/slayzone/commit/84a9913a5))
- **trpc:** A ws subscription stopped in its middlewares never subscribes (N3) ([54adb0951](https://github.com/debuglebowski/slayzone/commit/54adb0951))
- **worktrees:** Git routing takes one case-insensitive candidate (N6) ([fc47e72da](https://github.com/debuglebowski/slayzone/commit/fc47e72da))
- **terminal:** Client writes carry an id, applied once on any path (R1) ([eb09a1c55](https://github.com/debuglebowski/slayzone/commit/eb09a1c55))
- **computer-transport:** One relay request per reconnect; old computers asked once (N7) ([f40086f97](https://github.com/debuglebowski/slayzone/commit/f40086f97))
- **terminal:** Page direct backfill to fit a WebRTC message (R2) ([64e437586](https://github.com/debuglebowski/slayzone/commit/64e437586))
- **api:** The request's computer breaks a path tie between owners (N4) ([193e88f6b](https://github.com/debuglebowski/slayzone/commit/193e88f6b))
- **api:** Slay chat follow never skips a summary-only seq (R3) ([17a873671](https://github.com/debuglebowski/slayzone/commit/17a873671))
- **transport:** A release never drops a grant another holder just got (R4) ([9da4fcf48](https://github.com/debuglebowski/slayzone/commit/9da4fcf48))
- **trpc:** Register a pending ws subscription before the first await (P3) ([4bec78560](https://github.com/debuglebowski/slayzone/commit/4bec78560))
- **api:** A named computer never breaks a tie on the hub's disk (P2) ([d265c1713](https://github.com/debuglebowski/slayzone/commit/d265c1713))
- **artifacts:** No client-named path reaches the hub's disk unchecked (P1) ([96be431dd](https://github.com/debuglebowski/slayzone/commit/96be431dd))
- **hub:** Computer-routed artifact store follows the create split (P1) ([3d7a37825](https://github.com/debuglebowski/slayzone/commit/3d7a37825))
- **api:** Only hub-disk records own a path on the hub's disk (Q1) ([bf04104d2](https://github.com/debuglebowski/slayzone/commit/bf04104d2))
- **api:** A legacy project path is no extra owner in a tie (Q2) ([799ff95d8](https://github.com/debuglebowski/slayzone/commit/799ff95d8))
- **api:** A task on no computer is no record of the hub's disk (Q1) ([c91a66e79](https://github.com/debuglebowski/slayzone/commit/c91a66e79))
- **worktrees:** Git watch start resolves only once the watch is live (Q4) ([3a7cfe9f6](https://github.com/debuglebowski/slayzone/commit/3a7cfe9f6))
- **hub:** Login hubs never record a project folder on the hub's disk (R10-1) ([2f97464b4](https://github.com/debuglebowski/slayzone/commit/2f97464b4))
- **worktrees:** Watch the real gitdir of a symlinked .git (R10-3) ([279ff768d](https://github.com/debuglebowski/slayzone/commit/279ff768d))
- **worktrees:** Past the readiness cap a watch still loses no change (R10-2) ([28fdea6e2](https://github.com/debuglebowski/slayzone/commit/28fdea6e2))
- **worktrees:** A settle rescan after a watch goes live (R10-2) ([1491a3e83](https://github.com/debuglebowski/slayzone/commit/1491a3e83))
- **automations:** Cron catch-up waits for its computer (H1) ([16dd06d0e](https://github.com/debuglebowski/slayzone/commit/16dd06d0e))
- **computer:** Exec.run decodes output as one stream (M4) ([ff4210bb6](https://github.com/debuglebowski/slayzone/commit/ff4210bb6))
- **computer-transport:** An exit error before any output reaches the hub (M1) ([f13b2432b](https://github.com/debuglebowski/slayzone/commit/f13b2432b))
- **terminal:** A recovery shell continues the session's seq numbering (M2) ([009d943ac](https://github.com/debuglebowski/slayzone/commit/009d943ac))
- **worktrees:** Joiners of a failing git watch start are told (M3) ([9bb923b14](https://github.com/debuglebowski/slayzone/commit/9bb923b14))
- **computer:** A folder copy never copies protected state (M7) ([79ab5fc7f](https://github.com/debuglebowski/slayzone/commit/79ab5fc7f))
- **hub:** REST auth decides on the path express routes (M9, on main) ([8f355d4c7](https://github.com/debuglebowski/slayzone/commit/8f355d4c7))
- **api:** Close the owner-resolution gaps in access.ts (M8) ([3f22c81bf](https://github.com/debuglebowski/slayzone/commit/3f22c81bf))
- **api:** One computer's folders never decide another's paths (M9, on main) ([8a6e938fd](https://github.com/debuglebowski/slayzone/commit/8a6e938fd))
- **hub:** Register custom worktree bases and automation folders as local roots (M6) ([f11e18800](https://github.com/debuglebowski/slayzone/commit/f11e18800))
- **computer:** End process groups a crashed computer left running (M5) ([3e07be767](https://github.com/debuglebowski/slayzone/commit/3e07be767))
- **computer:** Reap only provably-own orphan groups (R2-1) ([295be8a4f](https://github.com/debuglebowski/slayzone/commit/295be8a4f))
- **hub:** Unregister work-folder roots no longer needed (M6 low) ([a10b09d33](https://github.com/debuglebowski/slayzone/commit/a10b09d33))
- **hub:** Key tracked work-folder roots by computer (M6 low) ([d71010c6f](https://github.com/debuglebowski/slayzone/commit/d71010c6f))
- **computer:** Retry start-time read under load so groups get recorded (R2-1) ([1199db25a](https://github.com/debuglebowski/slayzone/commit/1199db25a))
- **hub:** Keep work-folder roots that live task worktrees use (R3-1) ([b46cd6399](https://github.com/debuglebowski/slayzone/commit/b46cd6399))
- **settings:** Machine-local work-roots key never exported or imported (R3-2) ([02ab58e61](https://github.com/debuglebowski/slayzone/commit/02ab58e61))
- **hub:** Soft-deleted tasks keep their worktree root until purge (R4-1) ([e2af5cc47](https://github.com/debuglebowski/slayzone/commit/e2af5cc47))
- **task:** Trash purge deletes a task only after its worktree is removed (R5-1) ([42219ca3f](https://github.com/debuglebowski/slayzone/commit/42219ca3f))
- Biome format useAppBadge.ts ([1027fac90](https://github.com/debuglebowski/slayzone/commit/1027fac90))
- **chat:** No "switch to auto mode" prompt row in bypass sessions ([8b7c199cf](https://github.com/debuglebowski/slayzone/commit/8b7c199cf))
- **hubs:** Card sign-in status from live connection; tidy card layout ([097b54475](https://github.com/debuglebowski/slayzone/commit/097b54475))
- **transport:** Paged direct backfill never leaves a hole (L1) ([b682f8840](https://github.com/debuglebowski/slayzone/commit/b682f8840))
- **ai-config:** Save project instructions edit without a project item ([1c4cb5af4](https://github.com/debuglebowski/slayzone/commit/1c4cb5af4))
- **file-editor:** Surface failed watched-file saves ([c3fbaa093](https://github.com/debuglebowski/slayzone/commit/c3fbaa093))
- **ai-config:** Toast failed computer-file, skill and MCP writes ([7107e9dc5](https://github.com/debuglebowski/slayzone/commit/7107e9dc5))
- **hub:** Revoke chat direct grants when ownership moves ([e81fc8b1b](https://github.com/debuglebowski/slayzone/commit/e81fc8b1b))
- **hub:** Revocation drops grants still being registered ([52ba9a653](https://github.com/debuglebowski/slayzone/commit/52ba9a653))
- **terminal:** Backfill output missed on direct→relay fallback ([87e723bbe](https://github.com/debuglebowski/slayzone/commit/87e723bbe))
- **app:** CSP only names direct addresses the hub confirms it issued ([cde5d11e0](https://github.com/debuglebowski/slayzone/commit/cde5d11e0))
- **terminal:** Direct keystroke to a starting session is queued, not dropped ([50a16911b](https://github.com/debuglebowski/slayzone/commit/50a16911b))
- **terminal:** Keep key order across direct→hub write fallback ([d05456a03](https://github.com/debuglebowski/slayzone/commit/d05456a03))
- **computer:** Revoke a removed hub's direct grants ([ac0524c98](https://github.com/debuglebowski/slayzone/commit/ac0524c98))
- **terminal:** Deadline per direct call; desktop attach bounded ([03629b50f](https://github.com/debuglebowski/slayzone/commit/03629b50f))
- **app:** Direct-link gate knows every loopback spelling ([f4dc68de1](https://github.com/debuglebowski/slayzone/commit/f4dc68de1))
- **terminal:** A double-mounted session keeps its direct link ([f4d24308f](https://github.com/debuglebowski/slayzone/commit/f4d24308f))
- **terminal:** Launch codex with --no-daemon so its hooks reach slayzone ([83e235951](https://github.com/debuglebowski/slayzone/commit/83e235951))
- **terminal:** One input buffer per computer session ([cde4164f0](https://github.com/debuglebowski/slayzone/commit/cde4164f0))
- **chat:** Permission/tool answers always go through the hub ([43aadae79](https://github.com/debuglebowski/slayzone/commit/43aadae79))
- **computer:** Direct message budget per grant, not per socket ([0ca7a5e62](https://github.com/debuglebowski/slayzone/commit/0ca7a5e62))
- **platform:** Direct-link default hub id in its own module ([e5991e5bd](https://github.com/debuglebowski/slayzone/commit/e5991e5bd))
- **agent-turns:** Record turn snapshots again, terminal and chat ([2ec785321](https://github.com/debuglebowski/slayzone/commit/2ec785321))
- **usage-analytics:** Keep codex session id on resumed rollout parses ([92d4683f8](https://github.com/debuglebowski/slayzone/commit/92d4683f8))
- **terminal:** Submitted line ends at the write's last Enter ([f3d262aff](https://github.com/debuglebowski/slayzone/commit/f3d262aff))
- **direct-link:** One spelling for addresses with a default port ([8e2fbbf17](https://github.com/debuglebowski/slayzone/commit/8e2fbbf17))
- **hub:** Revocations during an issue's lookup and gates drop its grant ([fa943050c](https://github.com/debuglebowski/slayzone/commit/fa943050c))
- **app:** Keep renderer-csp free of workspace imports ([e1697d11a](https://github.com/debuglebowski/slayzone/commit/e1697d11a))
- **lint:** Comment hubIssues no-op unsubscribe ([ae7fd5d5c](https://github.com/debuglebowski/slayzone/commit/ae7fd5d5c))
- **settings:** Label app badge selects; badge spec picks Show as by name ([e1c2504d4](https://github.com/debuglebowski/slayzone/commit/e1c2504d4))
- **chat:** Files-changed reveal aims at the card, not its row ([05fb97fc5](https://github.com/debuglebowski/slayzone/commit/05fb97fc5))
- **chat:** Esc Esc survives a re-render between presses ([ca77b2f6e](https://github.com/debuglebowski/slayzone/commit/ca77b2f6e))
- **test-utils:** Test-file listing skips vitest fs module cache ([042552149](https://github.com/debuglebowski/slayzone/commit/042552149))
- **task:** Trash purge removes a worktree on the computer that made it ([0df6175b6](https://github.com/debuglebowski/slayzone/commit/0df6175b6))
- **codex-chat:** /btw cancel before fork turn id still interrupts it ([030a4c9c5](https://github.com/debuglebowski/slayzone/commit/030a4c9c5))
- **computer:** Upgrade waits for connector enrollment to settle ([3c93ae042](https://github.com/debuglebowski/slayzone/commit/3c93ae042))
- **ai-config:** Stale-skill counts stop flooding the computer on task changes ([ebb266b2c](https://github.com/debuglebowski/slayzone/commit/ebb266b2c))
- **chat:** Older-draft offer is known in the render that loads the draft ([13c8b1526](https://github.com/debuglebowski/slayzone/commit/13c8b1526))
- **platform:** FindOnPath looks PATH up on disk, not via a timed sh ([78467937f](https://github.com/debuglebowski/slayzone/commit/78467937f))
- **computer:** One slow ps or sysctl no longer forgets an orphan group ([9e0c44ff3](https://github.com/debuglebowski/slayzone/commit/9e0c44ff3))
- **chat:** Send waits for its tab's hydrate on the computer ([f8c9ae862](https://github.com/debuglebowski/slayzone/commit/f8c9ae862))
- **chat:** Desktop sends only once its tab's hydrate answered ([f5b180dc4](https://github.com/debuglebowski/slayzone/commit/f5b180dc4))
- **mobile:** Chat send waits for its tab's hydrate ([caebc097e](https://github.com/debuglebowski/slayzone/commit/caebc097e))
- **hub:** Keep hydrate-before-send order per chat tab ([821b685a6](https://github.com/debuglebowski/slayzone/commit/821b685a6))
- **browser:** Agent lock writes the panel's latest tabs, not a snapshot ([90d2e26fa](https://github.com/debuglebowski/slayzone/commit/90d2e26fa))
- **terminal:** A replaced session's exit cleanup no longer drops its successor ([f2e4ddbd0](https://github.com/debuglebowski/slayzone/commit/f2e4ddbd0))
- **terminal:** A session asked to die is no longer live ([aff3f655f](https://github.com/debuglebowski/slayzone/commit/aff3f655f))
- **artifacts:** Editor's own autosave echo is not an outside change ([a4e4cce74](https://github.com/debuglebowski/slayzone/commit/a4e4cce74))
- **computer-transport:** Spawns waiting for a computer's first hello start ([51edb6b31](https://github.com/debuglebowski/slayzone/commit/51edb6b31))
- **artifacts:** Rename from the context menu keeps its input focused ([dbd617f07](https://github.com/debuglebowski/slayzone/commit/dbd617f07))
- **app:** Fixed hub port kept when its holder leaves during the probe ([fef656bc0](https://github.com/debuglebowski/slayzone/commit/fef656bc0))
- **chat:** Preserve agents on task completion ([437ef161a](https://github.com/debuglebowski/slayzone/commit/437ef161a))
- **chat:** Probe Codex before watchdog kills ([37fe3c3c5](https://github.com/debuglebowski/slayzone/commit/37fe3c3c5))
- **hub:** Name SSO sign-in by provider, not always Microsoft ([cfadc0dc2](https://github.com/debuglebowski/slayzone/commit/cfadc0dc2))
- **hub-auth:** Word sign-in errors for the hub's SSO provider ([9b31cdc45](https://github.com/debuglebowski/slayzone/commit/9b31cdc45))
- **hub:** Absolute direct-grant cutoff; order IdP denials by signed evidence ([ec2e29f03](https://github.com/debuglebowski/slayzone/commit/ec2e29f03))
- **hub:** Per-operation persisted fence on open /trpc sockets; signed-only cutoff ([e2146b59b](https://github.com/debuglebowski/slayzone/commit/e2146b59b))
- **hub-auth:** Bind device token to the approving SSO, not the code's issue time ([3645eddd0](https://github.com/debuglebowski/slayzone/commit/3645eddd0))
- **hub-auth:** Device token binds only an approved code's recorded approval ([f3bd778a2](https://github.com/debuglebowski/slayzone/commit/f3bd778a2))
- **web:** Allow task-bound chat startup ([e682c410a](https://github.com/debuglebowski/slayzone/commit/e682c410a))
- Verify erasure before reporting completion ([23b475f42](https://github.com/debuglebowski/slayzone/commit/23b475f42))
- **chat:** Rebuild changed timeline checkpoints ([5e4e9fff7](https://github.com/debuglebowski/slayzone/commit/5e4e9fff7))
- **processes:** Local computer allows process folders, keeps user folders ([3f343e6fb](https://github.com/debuglebowski/slayzone/commit/3f343e6fb))
- **terminal:** Keep scrollback on computer restart; append-only history ([0b7128da8](https://github.com/debuglebowski/slayzone/commit/0b7128da8))
- **task:** Trash purge no longer cascade-deletes live subtasks ([0a1c5b39e](https://github.com/debuglebowski/slayzone/commit/0a1c5b39e))
- **file-editor:** Keys typed during a save or reload are kept ([08309dc2b](https://github.com/debuglebowski/slayzone/commit/08309dc2b))
- **release:** Cross-built apps ship target-arch node-datachannel ([6a2446f7b](https://github.com/debuglebowski/slayzone/commit/6a2446f7b))
- **erasure:** Keep subtasks, finish worktree deletes, no per-delete VACUUM ([f513696d7](https://github.com/debuglebowski/slayzone/commit/f513696d7))
- **release:** Node-pty conpty files match the target arch ([6b10f1aa3](https://github.com/debuglebowski/slayzone/commit/6b10f1aa3))
- **chat:** Root-cause robustness for chats and sessions (v200-v211) ([7d25d823c](https://github.com/debuglebowski/slayzone/commit/7d25d823c))
- **chat:** Robustness review findings ([0f31a4d76](https://github.com/debuglebowski/slayzone/commit/0f31a4d76))
- **paths:** Custom folders reachable from project root; nested projects create worktrees ([5d63471c5](https://github.com/debuglebowski/slayzone/commit/5d63471c5))
- **paths:** Review 2 findings — worktrees tab, terminal remount, user-chosen folders ([c35f1c3c7](https://github.com/debuglebowski/slayzone/commit/c35f1c3c7))
- **migrations:** V213 drop chat-mode rows from session_tab_recovery ([69a69d204](https://github.com/debuglebowski/slayzone/commit/69a69d204))
- **usage:** Later copy fills a missing usage task_id ([c6697e8b8](https://github.com/debuglebowski/slayzone/commit/c6697e8b8))
- **ci:** Soak test uses fake claude; lint persona tooling ([f8c483a50](https://github.com/debuglebowski/slayzone/commit/f8c483a50))
- **tabs:** Reach overflowing task tabs ([#180](https://github.com/debuglebowski/slayzone/pull/180))
- **deps:** Node-forge override ^1.4.1; allowlist 4 advisories until 1.4.3 clears age gate ([cb3df3d2f](https://github.com/debuglebowski/slayzone/commit/cb3df3d2f))
- **task-paths:** '' is unset; subtasks follow the parent's computer ([a059128d2](https://github.com/debuglebowski/slayzone/commit/a059128d2))
- **chat:** A removed computer's chats read unavailable, not offline ([c4cc93fd5](https://github.com/debuglebowski/slayzone/commit/c4cc93fd5))
- **chat:** Recovery of a removed computer still applies its retirement ([81f371541](https://github.com/debuglebowski/slayzone/commit/81f371541))
- **migrations:** V214 keeps a subtask holder a real write recorded ([bcc5ff9ab](https://github.com/debuglebowski/slayzone/commit/bcc5ff9ab))
- **chat:** A computer removal is never lost to a stale retirement pass ([2224cf35a](https://github.com/debuglebowski/slayzone/commit/2224cf35a))
- **chat:** No lost retirement pass; recovery shares the running one ([1e60c3557](https://github.com/debuglebowski/slayzone/commit/1e60c3557))
- **task:** A subtask copies its parent's holder as recorded ([531841566](https://github.com/debuglebowski/slayzone/commit/531841566))

### 💅 Refactors

- **terminal:** Lean pty-detection entry for computer ([c87c2c9f5](https://github.com/debuglebowski/slayzone/commit/c87c2c9f5))
- **computer:** Use shared terminal ring buffer ([0c8e3a57e](https://github.com/debuglebowski/slayzone/commit/0c8e3a57e))
- **terminal:** Single pty output detector ([42b766bbc](https://github.com/debuglebowski/slayzone/commit/42b766bbc))
- **processes:** Resolve each spawn's computer asynchronously ([c4c6c7da7](https://github.com/debuglebowski/slayzone/commit/c4c6c7da7))
- **worktrees:** Git op contract shared with computer ([39f66625f](https://github.com/debuglebowski/slayzone/commit/39f66625f))
- **worktrees:** Route git panel ops by checkout path ([b0bbc0494](https://github.com/debuglebowski/slayzone/commit/b0bbc0494))
- **agent-turns:** Turn snapshots on computer ([bdb16a830](https://github.com/debuglebowski/slayzone/commit/bdb16a830))
- **worktrees:** Route worktree lifecycle and AI merge git to computer ([6151e5146](https://github.com/debuglebowski/slayzone/commit/6151e5146))
- **ai-config:** Async config fs seam ([353853300](https://github.com/debuglebowski/slayzone/commit/353853300))
- **api:** Drop legacy chat_queue from access check ([77f4b51ef](https://github.com/debuglebowski/slayzone/commit/77f4b51ef))
- **chat:** Ownership from ownership records only ([c5fafa417](https://github.com/debuglebowski/slayzone/commit/c5fafa417))
- **hub:** Drop unused chat runtime imports from composition ([aa997d770](https://github.com/debuglebowski/slayzone/commit/aa997d770))
- **worktrees:** Drop hub-local git fallback ([8d4eaceaf](https://github.com/debuglebowski/slayzone/commit/8d4eaceaf))
- **worktrees:** Hub bundle carries no git exec ([1422ff075](https://github.com/debuglebowski/slayzone/commit/1422ff075))
- **processes:** Drop hub-local process fallback ([285a78d26](https://github.com/debuglebowski/slayzone/commit/285a78d26))
- **file-editor:** Drop hub-local workspace fs fallback ([df843b3b7](https://github.com/debuglebowski/slayzone/commit/df843b3b7))
- **automations:** Drop hub-local automation exec and slay init ([d3bd8b445](https://github.com/debuglebowski/slayzone/commit/d3bd8b445))
- **terminal:** Drop hub-local pty backend and shell probes ([5856fef75](https://github.com/debuglebowski/slayzone/commit/5856fef75))
- **terminal:** Drop leftover hub chat runtime and file scans ([5e512d7d1](https://github.com/debuglebowski/slayzone/commit/5e512d7d1))
- **ai-config:** Drop hub-local config fs fallback ([d843b21e5](https://github.com/debuglebowski/slayzone/commit/d843b21e5))
- **test-panel:** Drop hub-local test file scan fallback ([b6dee292e](https://github.com/debuglebowski/slayzone/commit/b6dee292e))
- **terminal:** Extract pty input analysis ([992bd46f9](https://github.com/debuglebowski/slayzone/commit/992bd46f9))
- **computer:** Serve direct links over any transport (M5 it.3) ([1e8a85d19](https://github.com/debuglebowski/slayzone/commit/1e8a85d19))
- **chat:** Share desktop's wait-for-hydrate as SessionReadyGate ([691cf0d39](https://github.com/debuglebowski/slayzone/commit/691cf0d39))

### 📖 Documentation

- Exec boundary after hub-local fallbacks removed ([a113454e1](https://github.com/debuglebowski/slayzone/commit/a113454e1))
- Direct client↔computer link design ([d175b063f](https://github.com/debuglebowski/slayzone/commit/d175b063f))
- Direct link ([c1313c165](https://github.com/debuglebowski/slayzone/commit/c1313c165))
- WebRTC direct link (M5 it.10) ([0fc7dfa05](https://github.com/debuglebowski/slayzone/commit/0fc7dfa05))
- **computers:** Keep resolveTaskComputer's JSDoc on it ([c64105d68](https://github.com/debuglebowski/slayzone/commit/c64105d68))
- **hub:** OIDC + IdP-role mode operator guide, env exception, rollout ([96de8bea2](https://github.com/debuglebowski/slayzone/commit/96de8bea2))

### 🏡 Chore

- **db:** Renumber migrations 192/193 → 193/194 ([01255ac0b](https://github.com/debuglebowski/slayzone/commit/01255ac0b))
- **db:** Renumber migrations 193/194 → 194/195 ([c1868064f](https://github.com/debuglebowski/slayzone/commit/c1868064f))
- **db:** Renumber branch migrations 194/195 to 195/196 above main's 194 (K4) ([0814bfd85](https://github.com/debuglebowski/slayzone/commit/0814bfd85))
- Format main's files and register its unregistered test (K9) ([8ff16c4fb](https://github.com/debuglebowski/slayzone/commit/8ff16c4fb))
- Register main's reply-mirror test; lint-clean the mirror test ([787c4695e](https://github.com/debuglebowski/slayzone/commit/787c4695e))
- **nix:** Update sources to 0.38.0 ([95cdf3c5d](https://github.com/debuglebowski/slayzone/commit/95cdf3c5d))
- **skills:** Sync generated SKILL.md files with the registry ([d05de2732](https://github.com/debuglebowski/slayzone/commit/d05de2732))
- **release:** Hub, computer, cli 0.38.1 service packages ([4abbd8ed3](https://github.com/debuglebowski/slayzone/commit/4abbd8ed3))
- **release:** Hub, computer, cli 0.38.2 service packages ([494521e09](https://github.com/debuglebowski/slayzone/commit/494521e09))
- **test:** Keep run-all.sh mode 644 ([40d4ba7cc](https://github.com/debuglebowski/slayzone/commit/40d4ba7cc))
- **skills:** Release freezes a migration persona; fix changelog path ([224d07570](https://github.com/debuglebowski/slayzone/commit/224d07570))

### ✅ Tests

- **terminal:** Prove hub vs computer pty detection parity ([c2e116576](https://github.com/debuglebowski/slayzone/commit/c2e116576))
- **hub:** Build historical hosts from the ref alone ([a168cb1a1](https://github.com/debuglebowski/slayzone/commit/a168cb1a1))
- **hub:** Idle-close on computer-reported pty state ([41abfa99d](https://github.com/debuglebowski/slayzone/commit/41abfa99d))
- **hub:** Fixtures for routed chat queue and backfilled legacy computers ([15c4d76da](https://github.com/debuglebowski/slayzone/commit/15c4d76da))
- Register this branch's new suites in run-all.sh ([f8390c826](https://github.com/debuglebowski/slayzone/commit/f8390c826))
- **transport:** Run the direct socket keepalive test under node ([1cf44113c](https://github.com/debuglebowski/slayzone/commit/1cf44113c))
- One review-regression suite for rounds 1-6 ([43b54fb34](https://github.com/debuglebowski/slayzone/commit/43b54fb34))
- **app:** The desktop hub never inherits SLAYZONE_HUB_STUN_ADDRESSES (it.5 follow-up) ([55b327124](https://github.com/debuglebowski/slayzone/commit/55b327124))
- Close the regression suite's gaps (N2) ([7c7193574](https://github.com/debuglebowski/slayzone/commit/7c7193574))
- **e2e:** Terminal falls back to the hub relay when the direct connect fails ([878b670e2](https://github.com/debuglebowski/slayzone/commit/878b670e2))
- **computer:** The K2 rename repro protects the file, not its folder (P4) ([0290d5785](https://github.com/debuglebowski/slayzone/commit/0290d5785))
- **api:** The hub-disk canary seeds what users can plant (Q3) ([4e2d6b164](https://github.com/debuglebowski/slayzone/commit/4e2d6b164))
- **api:** T-107's project at / is a pre-existing row now (R10-1) ([d035a9df7](https://github.com/debuglebowski/slayzone/commit/d035a9df7))
- **computer-transport:** Fix unsafe optional chain in M2 test (lint) ([fc20d4d0d](https://github.com/debuglebowski/slayzone/commit/fc20d4d0d))
- **api:** P2 fixture gives A a real hub-disk project (M8 follow-up) ([75bf94c3c](https://github.com/debuglebowski/slayzone/commit/75bf94c3c))
- Reap detached test fixtures when their owner dies ([d2a6aef74](https://github.com/debuglebowski/slayzone/commit/d2a6aef74))
- Register QA-5b AI config save regression ([897c6667b](https://github.com/debuglebowski/slayzone/commit/897c6667b))
- **computer:** Queued direct write test waits for both echoes ([f534923d0](https://github.com/debuglebowski/slayzone/commit/f534923d0))
- Register hubIssues and HubIssueBanners suites ([c1dd75b54](https://github.com/debuglebowski/slayzone/commit/c1dd75b54))
- **e2e:** Web-shell editor spec enrolls a computer on every hub ([a1631d79f](https://github.com/debuglebowski/slayzone/commit/a1631d79f))
- **e2e:** Gemini detect uses its own session id ([136c6cce1](https://github.com/debuglebowski/slayzone/commit/136c6cce1))
- **e2e:** New-project hub picker spec picks Hub B's computer ([d5b30318a](https://github.com/debuglebowski/slayzone/commit/d5b30318a))
- **platform:** Inject cli install target in cli-status test ([f1b4162ff](https://github.com/debuglebowski/slayzone/commit/f1b4162ff))
- **computer:** Document why gh nonzero-status test stays real-exec ([204a04edc](https://github.com/debuglebowski/slayzone/commit/204a04edc))
- **computer:** Hermetic git + injected probe in login-shell hook test ([ea02789d6](https://github.com/debuglebowski/slayzone/commit/ea02789d6))
- **computer:** Pty parity on one fake clock, exact idle-clock equality ([d6d574e2f](https://github.com/debuglebowski/slayzone/commit/d6d574e2f))
- **transport:** Connect pacing tests on injected clock + events ([f0963517c](https://github.com/debuglebowski/slayzone/commit/f0963517c))
- **computer:** Exec-run tests off the wall clock ([07e3c1aeb](https://github.com/debuglebowski/slayzone/commit/07e3c1aeb))
- **codex-chat:** Fake-server driver tests wait on events, not sleeps ([b36cc6e9b](https://github.com/debuglebowski/slayzone/commit/b36cc6e9b))
- **computer:** Proc admission test awaits real events, no sleeps ([d26ca432d](https://github.com/debuglebowski/slayzone/commit/d26ca432d))
- **computer:** Pty carry-seq + queued-deadline tests drop real timing ([81d8f7476](https://github.com/debuglebowski/slayzone/commit/81d8f7476))
- **pty:** Guard startup deadline drain under a stalled loop (P2) ([0530d6b2d](https://github.com/debuglebowski/slayzone/commit/0530d6b2d))
- **hub:** Leavers scenarios isolated, ticks awaited ([d5c251718](https://github.com/debuglebowski/slayzone/commit/d5c251718))
- **hub:** Stability audit 68/73 deterministic, keep notes ([e8295081d](https://github.com/debuglebowski/slayzone/commit/e8295081d))
- **hub:** Note why historical supervisor runs real ([f5993f123](https://github.com/debuglebowski/slayzone/commit/f5993f123))
- **e2e:** Chat Esc Esc spec drops the 800ms race ([393ce1ed2](https://github.com/debuglebowski/slayzone/commit/393ce1ed2))
- **e2e:** Answer-threads spec awaits real state ([01e2d3cfa](https://github.com/debuglebowski/slayzone/commit/01e2d3cfa))
- **pty:** Output-clears-deadline test drops 300ms/900ms race ([ccec8eb33](https://github.com/debuglebowski/slayzone/commit/ccec8eb33))
- **api:** Chat follow SSE reader settles its last read ([d605aed7e](https://github.com/debuglebowski/slayzone/commit/d605aed7e))
- **e2e:** Chat task handle targets its own tab's panel ([be68ffb2f](https://github.com/debuglebowski/slayzone/commit/be68ffb2f))
- **computer:** Workspace-changes round trip on injected git work ([9813c168b](https://github.com/debuglebowski/slayzone/commit/9813c168b))
- **computer:** Proc round trip gates writes on real frames ([e0e58b001](https://github.com/debuglebowski/slayzone/commit/e0e58b001))
- **terminal:** Exit-error mirror test awaits its own session's exit ([0e3f337b1](https://github.com/debuglebowski/slayzone/commit/0e3f337b1))
- **e2e:** Chat start latency perf specs (Claude + Codex) ([4579a3df4](https://github.com/debuglebowski/slayzone/commit/4579a3df4))
- Trim test-process PATH to dirs that exist, once each ([acb3773ec](https://github.com/debuglebowski/slayzone/commit/acb3773ec))
- **codex:** Turn sequence test allows model/list to land anywhere ([d82b376c5](https://github.com/debuglebowski/slayzone/commit/d82b376c5))
- Harness runs one fork per core, not two ([c59d7d343](https://github.com/debuglebowski/slayzone/commit/c59d7d343))
- **hub-auth:** Limiter-off test proves it without 30 password hashes ([489befb28](https://github.com/debuglebowski/slayzone/commit/489befb28))
- **e2e:** Chat start perf under RPC load, say why a reply never showed ([42bab9894](https://github.com/debuglebowski/slayzone/commit/42bab9894))
- **e2e:** Shell-history restart waits for seq's output, not its echo ([b0fe8867d](https://github.com/debuglebowski/slayzone/commit/b0fe8867d))
- **e2e:** WaitForPtySession says what the app holds when it times out ([431051002](https://github.com/debuglebowski/slayzone/commit/431051002))
- **e2e:** Conflict-banner test writes the file right after typing ([c37b3d27e](https://github.com/debuglebowski/slayzone/commit/c37b3d27e))
- **e2e:** Dev-server Open compares the tab URL as a URL ([5a240a408](https://github.com/debuglebowski/slayzone/commit/5a240a408))
- **e2e:** Terminal search reads its own match count, not any tabular-nums ([69c55dab7](https://github.com/debuglebowski/slayzone/commit/69c55dab7))
- **codex:** Conversation-switch test waits for the new thread's turn-init ([ba86aa3af](https://github.com/debuglebowski/slayzone/commit/ba86aa3af))
- **e2e:** CloseTopDialog bounds each close click and names what stayed open ([09bfdb0b0](https://github.com/debuglebowski/slayzone/commit/09bfdb0b0))
- **e2e:** Beforeunload-veto quit proves itself by exit code, not a 10s race ([c3b5eb942](https://github.com/debuglebowski/slayzone/commit/c3b5eb942))
- **e2e:** Devtools specs await devtools-opened instead of a 5s poll ([ba2decf0f](https://github.com/debuglebowski/slayzone/commit/ba2decf0f))
- **e2e:** Chat theme tokens checks each theme in its own test ([72133c657](https://github.com/debuglebowski/slayzone/commit/72133c657))
- **e2e:** Startup card test holds hydration until it has seen the card ([782768f7a](https://github.com/debuglebowski/slayzone/commit/782768f7a))
- Historical-supervisor runs alone after the unit lanes ([30365ca2d](https://github.com/debuglebowski/slayzone/commit/30365ca2d))
- Harness fails files that leak fixture processes; computer suites reap theirs ([1399a8d35](https://github.com/debuglebowski/slayzone/commit/1399a8d35))
- **app:** Hub env strip covers OIDC + IdP-role vars; probe expects ssoLabel ([9fa89c034](https://github.com/debuglebowski/slayzone/commit/9fa89c034))
- Make resolver, git-site and group-kill tests portable to Linux/Windows CI ([2bf230b76](https://github.com/debuglebowski/slayzone/commit/2bf230b76))
- **migrations:** Persona suite — real old-release data through today's upgrade ([899508836](https://github.com/debuglebowski/slayzone/commit/899508836))
- **migrations:** Chat-history personas + chat invariant ([60c94098c](https://github.com/debuglebowski/slayzone/commit/60c94098c))
- **migrations:** V0.38.0 full persona ([29e623f63](https://github.com/debuglebowski/slayzone/commit/29e623f63))
- **migrations:** Codex chat personas (v0.36.2 hub-held, v0.38.0 computer-held) ([7c2ccf845](https://github.com/debuglebowski/slayzone/commit/7c2ccf845))
- **migrations:** Lazy migrations + resume checks in persona suite ([eb7d8c825](https://github.com/debuglebowski/slayzone/commit/eb7d8c825))
- **migrations:** Personas p10-p12 ([018be620d](https://github.com/debuglebowski/slayzone/commit/018be620d))

### 🎨 Styles

- Biome format direct-link files ([750f36185](https://github.com/debuglebowski/slayzone/commit/750f36185))

### 🤖 CI

- **windows:** Run artifact-save flush test on windows runner ([2973e6ebd](https://github.com/debuglebowski/slayzone/commit/2973e6ebd))

### ❤️ Contributors

- Debuglebowski
- Ubuntu

## v0.38.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.37.2...v0.38.0)

### 🚀 Enhancements

- **file-editor:** Let signed-in web sessions edit their task's files ([885207da5](https://github.com/debuglebowski/slayzone/commit/885207da5))
- **settings:** Hub picker for hub-wide settings ([1a073494d](https://github.com/debuglebowski/slayzone/commit/1a073494d))
- **sidebar:** Blocked icon on tree-view tasks ([f6af24b7c](https://github.com/debuglebowski/slayzone/commit/f6af24b7c))
- **app:** App icon badge for unread/idle tasks ([7d2679112](https://github.com/debuglebowski/slayzone/commit/7d2679112))
- **computers:** Disable, delete, local computer joins every hub ([a3ddee963](https://github.com/debuglebowski/slayzone/commit/a3ddee963))
- **chat:** Pin messages to jump back to them ([47667a0bd](https://github.com/debuglebowski/slayzone/commit/47667a0bd))
- **app:** Badge setting to count only tasks open in tabs ([52db92f4a](https://github.com/debuglebowski/slayzone/commit/52db92f4a))
- **chat:** Reopen answer-threads panel after reload ([10ab7aaa6](https://github.com/debuglebowski/slayzone/commit/10ab7aaa6))

### 🩹 Fixes

- **web-shell:** Open tasks from tree sidebar clicks ([88b9c8a82](https://github.com/debuglebowski/slayzone/commit/88b9c8a82))
- **terminal:** Answer sync queries in the order they were asked ([f443e26e9](https://github.com/debuglebowski/slayzone/commit/f443e26e9))
- **tabs:** Clear unread flag on the task's owning hub ([5cda52f74](https://github.com/debuglebowski/slayzone/commit/5cda52f74))
- **mobile:** Terminal keyboard dismiss + scroll full-screen agents ([d81fb2b13](https://github.com/debuglebowski/slayzone/commit/d81fb2b13))
- **api:** Resolve project refs by unique id prefix ([5e1fcf6d8](https://github.com/debuglebowski/slayzone/commit/5e1fcf6d8))
- **transport:** Route desktop-host calls from remote hubs to local hub ([ec0c215c9](https://github.com/debuglebowski/slayzone/commit/ec0c215c9))
- **terminal:** Answer state queries from a server-side screen mirror ([09eb20ef3](https://github.com/debuglebowski/slayzone/commit/09eb20ef3))
- **cli:** Resolve slay via login-shell PATH, flag outdated copies ([f90bd9771](https://github.com/debuglebowski/slayzone/commit/f90bd9771))
- **test-utils:** Fail loudly when a package's test file listing fails ([403a09d38](https://github.com/debuglebowski/slayzone/commit/403a09d38))
- **terminal:** XTVERSION reports xterm 6.1.0-beta.315 ([7e5bfe456](https://github.com/debuglebowski/slayzone/commit/7e5bfe456))
- **terminal:** Graphemes addon decodes from its own byte range ([87e1e78c6](https://github.com/debuglebowski/slayzone/commit/87e1e78c6))
- **app:** Badge skips archived and done/canceled unread tasks ([b1eac53fd](https://github.com/debuglebowski/slayzone/commit/b1eac53fd))
- **settings:** Group app badge switches before dropdowns ([03b77fa96](https://github.com/debuglebowski/slayzone/commit/03b77fa96))
- **settings:** Show expired hub sessions instead of "Signed in" ([749bf9b3a](https://github.com/debuglebowski/slayzone/commit/749bf9b3a))

### 🏡 Chore

- **nix:** Update sources to 0.37.2 ([c92e7fad3](https://github.com/debuglebowski/slayzone/commit/c92e7fad3))
- Biome format ActiveTabSync.read-clear test ([4a201798f](https://github.com/debuglebowski/slayzone/commit/4a201798f))

### ✅ Tests

- Register ActiveTabSync read-clear and terminal reply mirror suites ([fea368128](https://github.com/debuglebowski/slayzone/commit/fea368128))
- **chat-runtime:** Build ownership fixtures on the full migrated schema ([464642cc1](https://github.com/debuglebowski/slayzone/commit/464642cc1))
- **api:** Admin REST route count follows join-token becoming user ([87bc879b1](https://github.com/debuglebowski/slayzone/commit/87bc879b1))
- **terminal:** Line-splitter linearity check takes best of 5 runs ([827542bf7](https://github.com/debuglebowski/slayzone/commit/827542bf7))
- **chat-runtime:** Drop unused db binding in migration fixture ([7ef0446db](https://github.com/debuglebowski/slayzone/commit/7ef0446db))
- **e2e:** Fix 108 on Linux; seed tour toast off ([6159e66e1](https://github.com/debuglebowski/slayzone/commit/6159e66e1))

### ❤️ Contributors

- Debuglebowski
- Ubuntu

## v0.37.2

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.37.1...v0.37.2)

### 🚀 Enhancements

- **settings:** Fold upgrade into computer row status ([56df62c61](https://github.com/debuglebowski/slayzone/commit/56df62c61))

### 🔥 Performance

- **release:** Build Windows x64/arm64 in parallel jobs, drop combined installer ([e49413325](https://github.com/debuglebowski/slayzone/commit/e49413325))
- **release:** Use node-pty prebuilds on Windows, smoke pty spawn ([1474c41a9](https://github.com/debuglebowski/slayzone/commit/1474c41a9))
- **release:** Memoize readdir in electron-builder module scan ([23747fe6a](https://github.com/debuglebowski/slayzone/commit/23747fe6a))
- **release:** Typecheck beside builds, cancel run on failure ([f9f1f65d8](https://github.com/debuglebowski/slayzone/commit/f9f1f65d8))
- **release:** Deploy Convex beside builds ([bf07eac89](https://github.com/debuglebowski/slayzone/commit/bf07eac89))
- **release:** Build JS once, builds wait for its artifact ([70b6e7af7](https://github.com/debuglebowski/slayzone/commit/70b6e7af7))
- **release:** Drop pnpm cache from build jobs ([904813c45](https://github.com/debuglebowski/slayzone/commit/904813c45))
- **release:** Start builds without preflight ([7ab00d2aa](https://github.com/debuglebowski/slayzone/commit/7ab00d2aa))

### 🩹 Fixes

- **test:** Register ComposerSubAgents suite ([0f4e2fcf5](https://github.com/debuglebowski/slayzone/commit/0f4e2fcf5))
- **release:** Ship LF line endings for shell scripts ([4e021bde6](https://github.com/debuglebowski/slayzone/commit/4e021bde6))
- **release:** Unpack JS build from stdin on Windows ([44c8aad4b](https://github.com/debuglebowski/slayzone/commit/44c8aad4b))
- **browser:** Parked background-task views stuck at 1x1 ([ac094f97e](https://github.com/debuglebowski/slayzone/commit/ac094f97e))
- **test:** Register browser-view-park suite ([fcc7a149e](https://github.com/debuglebowski/slayzone/commit/fcc7a149e))
- **chat:** One task per provider session ([692c7aa90](https://github.com/debuglebowski/slayzone/commit/692c7aa90))
- **hub:** App sign-in confirm page could not submit ([f4968a355](https://github.com/debuglebowski/slayzone/commit/f4968a355))
- **cli:** Use computer relay without task id ([a85a272d0](https://github.com/debuglebowski/slayzone/commit/a85a272d0))

### 🏡 Chore

- **nix:** Update sources to 0.37.1 ([839a71054](https://github.com/debuglebowski/slayzone/commit/839a71054))

### ❤️ Contributors

- Debuglebowski

## v0.37.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.37.0...v0.37.1)

### 🚀 Enhancements

- **chat:** Composer lists + stops background sub-agents ([955b5cbde](https://github.com/debuglebowski/slayzone/commit/955b5cbde))

### 🩹 Fixes

- **chat:** Hash sub-agent-lifecycle.ts as reducer source; guard local imports ([1c72b7c79](https://github.com/debuglebowski/slayzone/commit/1c72b7c79))
- **chat:** Unblock terminal Claude resume after 0.37.0 history move ([#172](https://github.com/debuglebowski/slayzone/pull/172))
- **pty:** Drop double exec in warm agent command ([#173](https://github.com/debuglebowski/slayzone/pull/173))
- **deps:** Hand-bump dompurify 3.4.17 for critical advisory ([a1e3d0aa9](https://github.com/debuglebowski/slayzone/commit/a1e3d0aa9))
- **chat:** Storage-only history never blocks agent starts ([950263d3c](https://github.com/debuglebowski/slayzone/commit/950263d3c))

### 🏡 Chore

- **nix:** Update sources to 0.37.0 ([49a0c09e6](https://github.com/debuglebowski/slayzone/commit/49a0c09e6))

### ❤️ Contributors

- Debuglebowski

## v0.37.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.36.4...v0.37.0)

### 🚀 Enhancements

- **chat:** Clear draft with double Escape ([50884693b](https://github.com/debuglebowski/slayzone/commit/50884693b))
- **chat:** Enable Codex prompt history ([e81af21a7](https://github.com/debuglebowski/slayzone/commit/e81af21a7))
- **chat:** Add native image attachments ([66f932f3d](https://github.com/debuglebowski/slayzone/commit/66f932f3d))
- **chat:** Add Codex permission timing choice ([1b210c107](https://github.com/debuglebowski/slayzone/commit/1b210c107))
- **chat:** Preview image attachments on hover ([2e4f34609](https://github.com/debuglebowski/slayzone/commit/2e4f34609))
- **chat:** Save per-turn workspace diffs ([e28f5cdef](https://github.com/debuglebowski/slayzone/commit/e28f5cdef))
- Add artifacts sidebar shortcut ([1b54701bb](https://github.com/debuglebowski/slayzone/commit/1b54701bb))
- **chat:** Style final plans as cards ([f0218cb71](https://github.com/debuglebowski/slayzone/commit/f0218cb71))
- **tasks:** Preserve scratch terminals and add board recovery ([3fa7eec62](https://github.com/debuglebowski/slayzone/commit/3fa7eec62))
- **codex:** Track background terminals ([b7c05af23](https://github.com/debuglebowski/slayzone/commit/b7c05af23))
- **computer:** Report running release versions ([28b3e7784](https://github.com/debuglebowski/slayzone/commit/28b3e7784))
- **ui:** Color permission mode options ([3db22a1a2](https://github.com/debuglebowski/slayzone/commit/3db22a1a2))
- **chat:** Provider logo in empty state ([4f4fd9665](https://github.com/debuglebowski/slayzone/commit/4f4fd9665))
- **computer:** Upgrade agents to hub releases ([3bc6c7383](https://github.com/debuglebowski/slayzone/commit/3bc6c7383))
- **chat:** Default permission mode per provider ([d59e6dd34](https://github.com/debuglebowski/slayzone/commit/d59e6dd34))
- **chat:** Default model + effort, picker info panes ([48d1c2393](https://github.com/debuglebowski/slayzone/commit/48d1c2393))
- **chat:** Switch Claude mode/model/effort mid-turn ([ad300c93c](https://github.com/debuglebowski/slayzone/commit/ad300c93c))
- **chat:** Full-width background jobs panel when expanded ([0610174e5](https://github.com/debuglebowski/slayzone/commit/0610174e5))
- **chat:** Resizable threads panel width ([1f15865cc](https://github.com/debuglebowski/slayzone/commit/1f15865cc))
- **artifacts:** Persist sidebar visibility + width per task ([207961690](https://github.com/debuglebowski/slayzone/commit/207961690))
- **chat:** /btw side questions ([3a068d8ae](https://github.com/debuglebowski/slayzone/commit/3a068d8ae))
- **chat:** Approval state on tool card, drop status line ([17ae19827](https://github.com/debuglebowski/slayzone/commit/17ae19827))
- **chat:** Compact composer footer ([3510ad172](https://github.com/debuglebowski/slayzone/commit/3510ad172))
- **mobile:** Board-centred redesign ([6dddf0112](https://github.com/debuglebowski/slayzone/commit/6dddf0112))
- **codex-chat:** Sub-agent rows, fold ended ones into Activities, turn triggers ([69668bfb1](https://github.com/debuglebowski/slayzone/commit/69668bfb1))
- **mobile:** TestFlight release config ([c510135c1](https://github.com/debuglebowski/slayzone/commit/c510135c1))
- **chat:** Sub-agents get their own expand button beside Activities ([c11f5f9a5](https://github.com/debuglebowski/slayzone/commit/c11f5f9a5))
- **mobile:** Demo mode for App Review ("Try demo") ([0ce8473db](https://github.com/debuglebowski/slayzone/commit/0ce8473db))
- **chat:** Name Monitor events that open agent turns ([5fd0d1dcd](https://github.com/debuglebowski/slayzone/commit/5fd0d1dcd))
- **chat:** Flatter user message card ([ea6bf47f3](https://github.com/debuglebowski/slayzone/commit/ea6bf47f3))
- **chat:** Add computer storage foundation ([a98d10b00](https://github.com/debuglebowski/slayzone/commit/a98d10b00))
- **chat:** Route history through computers ([6bd86bfd0](https://github.com/debuglebowski/slayzone/commit/6bd86bfd0))
- **chat:** Add backups and recovery fences ([b2655bdd1](https://github.com/debuglebowski/slayzone/commit/b2655bdd1))
- **chat:** Checkpoint computer file storage ([0d80ab949](https://github.com/debuglebowski/slayzone/commit/0d80ab949))
- **chat:** Migrate idle computer histories ([26415dc45](https://github.com/debuglebowski/slayzone/commit/26415dc45))
- **chat:** Enforce computer retention policy ([1afb1c006](https://github.com/debuglebowski/slayzone/commit/1afb1c006))
- **chat:** Show computer availability ([2309cdf72](https://github.com/debuglebowski/slayzone/commit/2309cdf72))
- **chat:** Richer context meter tooltip ([ced5a8e9d](https://github.com/debuglebowski/slayzone/commit/ced5a8e9d))
- **shortcuts:** Artifacts sidebar Cmd+Shift+S, screenshot Cmd+Shift+Y ([0cd5bd6b0](https://github.com/debuglebowski/slayzone/commit/0cd5bd6b0))
- **processes:** Slay processes start/stop/restart; remove replaces kill ([ebe994573](https://github.com/debuglebowski/slayzone/commit/ebe994573))
- **chat:** Send queued message into running turn; queued rows show at once ([0707a97df](https://github.com/debuglebowski/slayzone/commit/0707a97df))
- **chat:** Dismiss button on draft-conflict banner ([66e7e50f2](https://github.com/debuglebowski/slayzone/commit/66e7e50f2))
- **sidebar:** Startup progress card ([559edb64a](https://github.com/debuglebowski/slayzone/commit/559edb64a))
- **chat:** Label turn part cut by sent-into-turn message ([d8300ba4f](https://github.com/debuglebowski/slayzone/commit/d8300ba4f))
- **chat:** Cmd+Shift+Enter sends into running turn ([e4b2befff](https://github.com/debuglebowski/slayzone/commit/e4b2befff))
- **chat:** Centered open-failure state replaces composer ([8978ae022](https://github.com/debuglebowski/slayzone/commit/8978ae022))
- **cli:** Slay chat + slay agent — drive chat-mode agents from the CLI ([9eb39e7cc](https://github.com/debuglebowski/slayzone/commit/9eb39e7cc))
- **cli:** Slay tasks update --agent — switch agent mode via hub op ([281417483](https://github.com/debuglebowski/slayzone/commit/281417483))
- **sidebar:** Startup card counts what's left, incl. chats + terminals ([755a7d178](https://github.com/debuglebowski/slayzone/commit/755a7d178))
- **cli:** Slay agent start — wake agent w/o message ([8c1ea2a76](https://github.com/debuglebowski/slayzone/commit/8c1ea2a76))
- **app:** Splash waits for local computer hub connection (10s cap) ([1f3334d2b](https://github.com/debuglebowski/slayzone/commit/1f3334d2b))
- **app:** DEV-badged dock icon for unpackaged runs ([d5141c7c4](https://github.com/debuglebowski/slayzone/commit/d5141c7c4))

### 🔥 Performance

- **transport:** Compact upload bytes; fix slow/flaky tests ([5a1c81f11](https://github.com/debuglebowski/slayzone/commit/5a1c81f11))
- **hub:** Run data + diagnostics SQLite on worker threads ([b63f4c429](https://github.com/debuglebowski/slayzone/commit/b63f4c429))
- **hub:** Index agent_sessions.conversation_id (v193) for boot diagnostics pass ([eec990ae7](https://github.com/debuglebowski/slayzone/commit/eec990ae7))

### 🩹 Fixes

- **chat:** Show answers only after turn completion ([ec086f495](https://github.com/debuglebowski/slayzone/commit/ec086f495))
- Release panel claims on primary window close ([1713fd23c](https://github.com/debuglebowski/slayzone/commit/1713fd23c))
- **chat:** Keep late diagnostics with reply ([b6c0b4136](https://github.com/debuglebowski/slayzone/commit/b6c0b4136))
- Skip terminal-first spawn for chat modes ([c2cf6c6c7](https://github.com/debuglebowski/slayzone/commit/c2cf6c6c7))
- **chat:** Align composer cards and spacing ([32d3225b8](https://github.com/debuglebowski/slayzone/commit/32d3225b8))
- **chat:** Add padding beyond auto-scroll end ([bb0f68d47](https://github.com/debuglebowski/slayzone/commit/bb0f68d47))
- **chat:** Skip auto-scroll on history arrows ([2b99220a8](https://github.com/debuglebowski/slayzone/commit/2b99220a8))
- **chat:** Move active jobs into composer card ([73b96aa2d](https://github.com/debuglebowski/slayzone/commit/73b96aa2d))
- **sidebar:** Support tree reordering across hubs ([54cf48e55](https://github.com/debuglebowski/slayzone/commit/54cf48e55))
- **chat:** Space messages and preserve hover inset ([6cb87c9f8](https://github.com/debuglebowski/slayzone/commit/6cb87c9f8))
- **chat:** Unify turn file changes review ([12334d03f](https://github.com/debuglebowski/slayzone/commit/12334d03f))
- Add artifacts sidebar toggle tooltip ([85d88cd76](https://github.com/debuglebowski/slayzone/commit/85d88cd76))
- **chat:** Show interrupted turns with hover actions ([8d154932d](https://github.com/debuglebowski/slayzone/commit/8d154932d))
- **chat:** Border and align activity narratives ([463efcf3e](https://github.com/debuglebowski/slayzone/commit/463efcf3e))
- **chat:** Subtly tint interrupted turn status ([01ed350bb](https://github.com/debuglebowski/slayzone/commit/01ed350bb))
- **chat:** Stop auto-scroll while typing ([c1d189e9a](https://github.com/debuglebowski/slayzone/commit/c1d189e9a))
- Preserve tabs across stale hub snapshots ([102b30829](https://github.com/debuglebowski/slayzone/commit/102b30829))
- **web:** Handle unavailable task resources ([94e724a3b](https://github.com/debuglebowski/slayzone/commit/94e724a3b))
- Route slay setup to task computer ([980d0815e](https://github.com/debuglebowski/slayzone/commit/980d0815e))
- **chat:** Move fork to assistant answers ([fcd489e29](https://github.com/debuglebowski/slayzone/commit/fcd489e29))
- **chat:** Label agent-cut turns 'Turn interrupted' ([eac1f3b54](https://github.com/debuglebowski/slayzone/commit/eac1f3b54))
- **chat:** Keep first claude msg on new session; live bypass switch ([e448edfde](https://github.com/debuglebowski/slayzone/commit/e448edfde))
- **hub:** ClaimSession no-op instead of throwing ([d0a0a6219](https://github.com/debuglebowski/slayzone/commit/d0a0a6219))
- Route chat restart through chat transport ([2c295c049](https://github.com/debuglebowski/slayzone/commit/2c295c049))
- **tabs:** Keep saved tabs on failed boot read; log auto-closes ([27f327e81](https://github.com/debuglebowski/slayzone/commit/27f327e81))
- **computer:** Harden upgrade recovery ([99ca4c285](https://github.com/debuglebowski/slayzone/commit/99ca4c285))
- **computer:** Retain output while hub offline ([64bc2448b](https://github.com/debuglebowski/slayzone/commit/64bc2448b))
- **chat:** Honor default perms; fresh pills on provider switch ([0de84a650](https://github.com/debuglebowski/slayzone/commit/0de84a650))
- **chat:** Esc gives back msg not yet started by CLI ([a95df98b9](https://github.com/debuglebowski/slayzone/commit/a95df98b9))
- **chat:** Jobs panel skips open turn's own jobs ([abf848d38](https://github.com/debuglebowski/slayzone/commit/abf848d38))
- **chat:** Bg sub-agents not completed at launch; one interrupt marker per turn ([b34d5e929](https://github.com/debuglebowski/slayzone/commit/b34d5e929))
- **chat:** Hide empty/unknown turn changes card ([0996cd3b5](https://github.com/debuglebowski/slayzone/commit/0996cd3b5))
- **chat:** Timeline scrollbar at panel's right edge ([510bafa01](https://github.com/debuglebowski/slayzone/commit/510bafa01))
- **chat:** Cap question/plan prompt width to chat column ([c07b44c6a](https://github.com/debuglebowski/slayzone/commit/c07b44c6a))
- **chat:** Sticky answer footer buttons ([9b6c82769](https://github.com/debuglebowski/slayzone/commit/9b6c82769))
- Resolve chat races and e2e failures ([c607eb7a9](https://github.com/debuglebowski/slayzone/commit/c607eb7a9))
- **chat:** Composer resizes on width change, footer wraps ([05a1e2957](https://github.com/debuglebowski/slayzone/commit/05a1e2957))
- **chat:** Auto-scroll lets go when user scrolls away ([5aa3bf4a7](https://github.com/debuglebowski/slayzone/commit/5aa3bf4a7))
- **chat:** Sticky footer + hover state for running turns ([ae46104ab](https://github.com/debuglebowski/slayzone/commit/ae46104ab))
- **computer:** Harden upgrade lifecycle ([eb90185bf](https://github.com/debuglebowski/slayzone/commit/eb90185bf))
- **computer:** Merge upgrade lifecycle fixes ([a3e860a9a](https://github.com/debuglebowski/slayzone/commit/a3e860a9a))
- **deps:** Security bumps + green main checks ([de64be570](https://github.com/debuglebowski/slayzone/commit/de64be570))
- Repair chat scrolling and E2E races ([65cce9eaa](https://github.com/debuglebowski/slayzone/commit/65cce9eaa))
- Green main check lints ([fbf691341](https://github.com/debuglebowski/slayzone/commit/fbf691341))
- **computer:** Session host keeps wss for loopback front ends ([88f2eb666](https://github.com/debuglebowski/slayzone/commit/88f2eb666))
- **computer:** Stabilize upgrade validation ([ec327088a](https://github.com/debuglebowski/slayzone/commit/ec327088a))
- **computer:** Handle Windows validation paths ([ae7cc084d](https://github.com/debuglebowski/slayzone/commit/ae7cc084d))
- **chat:** /effort hint per model; no lost/merged lines across backfill gaps ([7b75c0ca7](https://github.com/debuglebowski/slayzone/commit/7b75c0ca7))
- **computer:** Exit after native probe completes ([5cd387999](https://github.com/debuglebowski/slayzone/commit/5cd387999))
- **chat:** Invalidate changed reducer checkpoints ([40188b441](https://github.com/debuglebowski/slayzone/commit/40188b441))
- **test:** No test can reach the caller's live hub ([81c35d7d7](https://github.com/debuglebowski/slayzone/commit/81c35d7d7))
- **chat:** Sub-agents are their own rows beside Activities, not inside ([c4c9839d0](https://github.com/debuglebowski/slayzone/commit/c4c9839d0))
- **chat:** Inject title/desc shortcuts work in chat mode ([074c1b4cd](https://github.com/debuglebowski/slayzone/commit/074c1b4cd))
- **chat:** Empty text/thinking blocks are no activity ([349d6e1a6](https://github.com/debuglebowski/slayzone/commit/349d6e1a6))
- **mobile:** Dev auto sign-in once per launch, not after sign-out ([2935f0169](https://github.com/debuglebowski/slayzone/commit/2935f0169))
- **chat:** Align activity message rows with tool cards ([863f0a6c2](https://github.com/debuglebowski/slayzone/commit/863f0a6c2))
- **mobile:** Demo serves redesign's projects.create + task.archiveMany ([aeadea021](https://github.com/debuglebowski/slayzone/commit/aeadea021))
- **chat:** Preserve main features after rebase ([31199f7bd](https://github.com/debuglebowski/slayzone/commit/31199f7bd))
- **chat:** Preserve main permission scopes ([01aff9788](https://github.com/debuglebowski/slayzone/commit/01aff9788))
- **chat:** Harden archive restore and file access ([95e842bf2](https://github.com/debuglebowski/slayzone/commit/95e842bf2))
- **chat:** Harden task fences and artifacts ([e98904ef8](https://github.com/debuglebowski/slayzone/commit/e98904ef8))
- **chat:** Isolate client draft journals ([14f0b0df0](https://github.com/debuglebowski/slayzone/commit/14f0b0df0))
- **chat:** Persist folder deletion fences ([7a92e2d95](https://github.com/debuglebowski/slayzone/commit/7a92e2d95))
- **chat:** Keep diagnostics on owning computers ([149a44563](https://github.com/debuglebowski/slayzone/commit/149a44563))
- **chat:** Preserve computer runtime parity ([1c3458851](https://github.com/debuglebowski/slayzone/commit/1c3458851))
- **test:** Tests get a throwaway home and a moved hub port block ([927a5b1d9](https://github.com/debuglebowski/slayzone/commit/927a5b1d9))
- **chat:** Retain supervisor storage identity ([f120de53f](https://github.com/debuglebowski/slayzone/commit/f120de53f))
- **chat:** Preserve session modes during recovery ([5013ed0b5](https://github.com/debuglebowski/slayzone/commit/5013ed0b5))
- **chat:** Send wire attachment refs during migration ([bde287f34](https://github.com/debuglebowski/slayzone/commit/bde287f34))
- **platform:** Chain postinstall.js in skipped-builds fix ([ed9673300](https://github.com/debuglebowski/slayzone/commit/ed9673300))
- **chat:** Harden storage migration and recovery ([84c071421](https://github.com/debuglebowski/slayzone/commit/84c071421))
- **chat:** Reclaim deleted session bindings ([db24fde0e](https://github.com/debuglebowski/slayzone/commit/db24fde0e))
- **chat:** Hide zero changes card for edits outside workspace ([7c09bd54d](https://github.com/debuglebowski/slayzone/commit/7c09bd54d))
- **chat:** Streamline chat startup ([e8013f303](https://github.com/debuglebowski/slayzone/commit/e8013f303))
- **chat:** Fold API retries into one live row ([c4b129088](https://github.com/debuglebowski/slayzone/commit/c4b129088))
- **chat:** Harden migration and recovery ([85e87fc7b](https://github.com/debuglebowski/slayzone/commit/85e87fc7b))
- **chat:** Show turn trigger as header inside its turn block ([20b6e6711](https://github.com/debuglebowski/slayzone/commit/20b6e6711))
- **tasks:** Closing scratch tab stops its agents ([d2e505f32](https://github.com/debuglebowski/slayzone/commit/d2e505f32))
- **chat:** Readable turn triggers for watches and sub-agents ([27b5f4d74](https://github.com/debuglebowski/slayzone/commit/27b5f4d74))
- **chat:** Draft banners match composer width ([91ca34c42](https://github.com/debuglebowski/slayzone/commit/91ca34c42))
- **terminal:** Resume claude sessions that moved into a worktree ([bb0934957](https://github.com/debuglebowski/slayzone/commit/bb0934957))
- **chat:** Show stopped agent as dead at once ([167c912e3](https://github.com/debuglebowski/slayzone/commit/167c912e3))
- **chat:** Force recovery only on computer reconnect ([b42e82d39](https://github.com/debuglebowski/slayzone/commit/b42e82d39))
- Packaged quit hang, startup rejection, task-window refresh ([87eabff7e](https://github.com/debuglebowski/slayzone/commit/87eabff7e))
- Green CI on main ([7d10965c9](https://github.com/debuglebowski/slayzone/commit/7d10965c9))
- Remaining CI failures from unpushed commits ([8458e7af7](https://github.com/debuglebowski/slayzone/commit/8458e7af7))
- **hub:** Build swaps bin.cjs in atomically ([c1402da16](https://github.com/debuglebowski/slayzone/commit/c1402da16))
- **chat:** Agent-started turn's late workspace capture no empty turn block ([e278d7e68](https://github.com/debuglebowski/slayzone/commit/e278d7e68))
- Release blockers from v0.36.4 review ([6ae14aeec](https://github.com/debuglebowski/slayzone/commit/6ae14aeec))
- **chat:** Orphan task notice no stuck sub-agents; no empty turn blocks; one-line trigger cards ([d1e6eed2c](https://github.com/debuglebowski/slayzone/commit/d1e6eed2c))
- **chat:** Own unacked draft save no longer false conflict ([3ac8f6bec](https://github.com/debuglebowski/slayzone/commit/3ac8f6bec))
- **env:** Keep SlayZone's NODE_ENV=production out of task terminals ([#171](https://github.com/debuglebowski/slayzone/pull/171))
- Green CI — hermetic durable-fs test; NODE_ENV typing under mobile ([d3b54a106](https://github.com/debuglebowski/slayzone/commit/d3b54a106))
- **chat:** Reconnect re-syncs only changed conversations ([68e384427](https://github.com/debuglebowski/slayzone/commit/68e384427))
- **chat:** Watchdog ignores host sleep; restarts agents it kills ([31b3b8dd1](https://github.com/debuglebowski/slayzone/commit/31b3b8dd1))
- Never adopt another macOS user's hub on shared loopback ([b18062e55](https://github.com/debuglebowski/slayzone/commit/b18062e55))
- Task tabs timing out on boot ([8bf1258c3](https://github.com/debuglebowski/slayzone/commit/8bf1258c3))
- **computer:** Request timeouts ignore host sleep ([733ee59ad](https://github.com/debuglebowski/slayzone/commit/733ee59ad))
- **db:** Guard v193 index on agent_sessions existing (skeleton test DBs) ([298c94a9c](https://github.com/debuglebowski/slayzone/commit/298c94a9c))
- **chat:** Stopped turn's late output no longer reopens it ([e38d3ee84](https://github.com/debuglebowski/slayzone/commit/e38d3ee84))
- **chat:** Stop shows at once; repeat presses ignored ([e59fff4e1](https://github.com/debuglebowski/slayzone/commit/e59fff4e1))
- **chat:** Esc restores the withdrawn message; Send now after Stop; double-Esc undo; no false draft conflict ([ce031b335](https://github.com/debuglebowski/slayzone/commit/ce031b335))
- **chat:** History reads fall back to hub rows while migration waits on running agents ([39c2a16be](https://github.com/debuglebowski/slayzone/commit/39c2a16be))
- **e2e:** UserData migration reads the worker sandbox, not the real userData ([6f69acc57](https://github.com/debuglebowski/slayzone/commit/6f69acc57))
- **chat:** Report background state + background-job count ([a0da440b1](https://github.com/debuglebowski/slayzone/commit/a0da440b1))

### 💅 Refactors

- **chat:** Remove response cards and avatars ([35b167155](https://github.com/debuglebowski/slayzone/commit/35b167155))
- **chat:** Drop turn outline popover; Cmd+K Go to turn + keys stay ([63bb90e0c](https://github.com/debuglebowski/slayzone/commit/63bb90e0c))
- "terminal mode" → "agent" across UI, code, API, DB ([55085395f](https://github.com/debuglebowski/slayzone/commit/55085395f))

### 📖 Documentation

- Plan persistent computer sessions ([225bf4050](https://github.com/debuglebowski/slayzone/commit/225bf4050))
- **chat:** Record migration delivery checks ([44bafbba2](https://github.com/debuglebowski/slayzone/commit/44bafbba2))

### 🏡 Chore

- **nix:** Update sources to 0.36.4 ([73f32bb1a](https://github.com/debuglebowski/slayzone/commit/73f32bb1a))
- **mobile:** Bump iOS build number to 3 ([89cb60dea](https://github.com/debuglebowski/slayzone/commit/89cb60dea))

### ✅ Tests

- **computer:** Harden cross-platform upgrades ([ae3d39b21](https://github.com/debuglebowski/slayzone/commit/ae3d39b21))
- Register new suites, fix chat-data-ops schema + codex /btw race ([0b121768f](https://github.com/debuglebowski/slayzone/commit/0b121768f))
- **mobile:** Port demo tests to board UI ([735d6290e](https://github.com/debuglebowski/slayzone/commit/735d6290e))
- **chat:** Stabilize desktop interaction checks ([fc9ddddac](https://github.com/debuglebowski/slayzone/commit/fc9ddddac))
- **chat:** Harden isolated performance checks ([3b4bb92af](https://github.com/debuglebowski/slayzone/commit/3b4bb92af))
- **hub:** Opt-in production-copy migration audit + pilot reports ([215519804](https://github.com/debuglebowski/slayzone/commit/215519804))
- Harness tests correct on headless Linux ([9d8495bc7](https://github.com/debuglebowski/slayzone/commit/9d8495bc7))
- **chat:** Record reducer hash after format-only change (version stays 14) ([fb4c1eed3](https://github.com/debuglebowski/slayzone/commit/fb4c1eed3))
- **chat:** Record reducer hash after comment-only change (version stays 14) ([2f44968a2](https://github.com/debuglebowski/slayzone/commit/2f44968a2))
- **fake-claude:** Don't inherit caller's CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING ([6e163859a](https://github.com/debuglebowski/slayzone/commit/6e163859a))
- **e2e:** Screenshot spec uses a short fake path ([eb23c032c](https://github.com/debuglebowski/slayzone/commit/eb23c032c))
- **e2e:** Chat-queue delete spec asserts the deleted-conversation contract ([812db4ccc](https://github.com/debuglebowski/slayzone/commit/812db4ccc))
- **e2e:** Theme-tokens spec expands the collapsed Sub-agents group ([0ded6f1ff](https://github.com/debuglebowski/slayzone/commit/0ded6f1ff))

### 🎨 Styles

- Biome format chat-timeline + activity-view (green lint) ([6815ecb62](https://github.com/debuglebowski/slayzone/commit/6815ecb62))

### 🤖 CI

- **windows:** Run artifact-save flush test on windows runner ([3e74fbfcd](https://github.com/debuglebowski/slayzone/commit/3e74fbfcd))

### ❤️ Contributors

- Debuglebowski

## v0.36.4

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.36.3...v0.36.4)

Chat improvements, including full Codex support.

### ⚠️ Breaking Changes

- **computer:** Update hubs and connected computers together; remote terminal protocol v4 is incompatible with older peers.

### 🚀 Enhancements

- **chat:** Codex UI — tool cards, approval cards, provider wording ([dcf74a40e](https://github.com/debuglebowski/slayzone/commit/dcf74a40e))
- **mobile:** Task board: kanban, list, tree, moves, filters, task search ([6267ae665](https://github.com/debuglebowski/slayzone/commit/6267ae665))
- **mobile:** Create, edit and organise tasks ([ac9fee9e4](https://github.com/debuglebowski/slayzone/commit/ac9fee9e4))
- **chat:** Paged history — open any session in ~0.3 s ([1de26ae6a](https://github.com/debuglebowski/slayzone/commit/1de26ae6a))
- **sidebar:** Hub name pill on tree project rows ([abae05d49](https://github.com/debuglebowski/slayzone/commit/abae05d49))
- **sidebar:** Hub-tinted badge, no red hub colors ([b1b5c51cf](https://github.com/debuglebowski/slayzone/commit/b1b5c51cf))
- **codex:** Add plan approval handoff ([4eb13f4b6](https://github.com/debuglebowski/slayzone/commit/4eb13f4b6))
- **chat:** Refine display settings ([fc8de130c](https://github.com/debuglebowski/slayzone/commit/fc8de130c))
- **chat:** Group agent turn activity ([77c9fd539](https://github.com/debuglebowski/slayzone/commit/77c9fd539))
- **chat:** Add orbital loading dots ([2097ef9d9](https://github.com/debuglebowski/slayzone/commit/2097ef9d9))
- **chat:** Add answer threads and hover toolbar ([d4290fa04](https://github.com/debuglebowski/slayzone/commit/d4290fa04))
- **chat:** Refine tool and file summaries ([91e4f1a3a](https://github.com/debuglebowski/slayzone/commit/91e4f1a3a))

### 🔥 Performance

- **chat:** Linear history replay, open as one batch ([7924d9740](https://github.com/debuglebowski/slayzone/commit/7924d9740))

### 🩹 Fixes

- **computer:** Wait for confirmed process exit and scope terminal traffic to each spawn so delayed commands cannot affect replacement sessions ([10058a961](https://github.com/debuglebowski/slayzone/commit/10058a961)).
- **computer:** Resolve remote shell and account environment on the computer ([afb285960](https://github.com/debuglebowski/slayzone/commit/afb285960)).
- **chat:** Support ES2022 plan approval hosts ([010c32765](https://github.com/debuglebowski/slayzone/commit/010c32765))
- **chat:** Codex engine — models from CLI, resume, Stop, approvals ([18f8384cc](https://github.com/debuglebowski/slayzone/commit/18f8384cc))
- **terminal:** Revived task always resumes its conversation ([e3731c6e2](https://github.com/debuglebowski/slayzone/commit/e3731c6e2))
- **projects:** Pick computer + folder on the chosen hub ([da3ce1235](https://github.com/debuglebowski/slayzone/commit/da3ce1235))
- **federation:** Load remote hub projects after late connect; hub badges ([4614dd852](https://github.com/debuglebowski/slayzone/commit/4614dd852))
- **federation:** Project/task dialogs talk to owning hub ([9011f86ad](https://github.com/debuglebowski/slayzone/commit/9011f86ad))
- **task:** Persist dev server toast dismissal ([801b3e2d5](https://github.com/debuglebowski/slayzone/commit/801b3e2d5))
- **chat:** Prompt row marker on one line; Codex models from hub everywhere ([cc1ff8171](https://github.com/debuglebowski/slayzone/commit/cc1ff8171))
- **chat:** Remove composer keyboard hint ([b3a6f6c29](https://github.com/debuglebowski/slayzone/commit/b3a6f6c29))
- **chat:** Preserve Codex drafts on reload ([c4d771a01](https://github.com/debuglebowski/slayzone/commit/c4d771a01))
- **sessions:** Show and count chat history ([7371e7fff](https://github.com/debuglebowski/slayzone/commit/7371e7fff))
- **chat:** Unify prompt card choices ([f0ee961e4](https://github.com/debuglebowski/slayzone/commit/f0ee961e4))
- **chat:** Narrow display popup ([43ee02893](https://github.com/debuglebowski/slayzone/commit/43ee02893))
- **cli:** Authenticate remote task commands ([01601bc33](https://github.com/debuglebowski/slayzone/commit/01601bc33))
- **chat:** Keep loading after intermediate replies ([38d53b68f](https://github.com/debuglebowski/slayzone/commit/38d53b68f))
- **pty:** Use computer shell and environment ([b5a95bddf](https://github.com/debuglebowski/slayzone/commit/b5a95bddf))
- **pty:** Serialize process replacement ([7b3ad812a](https://github.com/debuglebowski/slayzone/commit/7b3ad812a))
- **session:** Capture delayed Codex session IDs ([f44385cea](https://github.com/debuglebowski/slayzone/commit/f44385cea))
- **terminal:** Handle Claude session conflicts ([1f5e81864](https://github.com/debuglebowski/slayzone/commit/1f5e81864))
- **chat:** Preserve history on agent restart ([cfc2fe575](https://github.com/debuglebowski/slayzone/commit/cfc2fe575))
- **chat:** Separate diagnostics from turn errors ([d4fa64a6f](https://github.com/debuglebowski/slayzone/commit/d4fa64a6f))
- **codex:** Retain failed patch diagnostics ([65982df4e](https://github.com/debuglebowski/slayzone/commit/65982df4e))

### 🏡 Chore

- **nix:** Update sources to 0.36.3 ([e2420c69d](https://github.com/debuglebowski/slayzone/commit/e2420c69d))

### ✅ Tests

- **chat:** Codex safety net — fake app-server, recordings, drift check ([51c7d3205](https://github.com/debuglebowski/slayzone/commit/51c7d3205))

### ❤️ Contributors

- Debuglebowski

## v0.36.3

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.36.2...v0.36.3)

### 🚀 Enhancements

- **mobile:** Expo app spike — hub sign-in + task list on iPhone/iPad ([0651e579d](https://github.com/debuglebowski/slayzone/commit/0651e579d))
- **chat:** Chat colours follow the theme ([b7dbb643c](https://github.com/debuglebowski/slayzone/commit/b7dbb643c))
- **chat:** CLI slash commands, /compact, context meter, prompt history ([1f1768691](https://github.com/debuglebowski/slayzone/commit/1f1768691))
- **mobile:** Expo SDK 58 (RN 0.88.1, workspace React 19.3.1) ([e0a61b2e8](https://github.com/debuglebowski/slayzone/commit/e0a61b2e8))
- **mobile:** Colours from desktop's theme presets (@slayzone/theme-tokens) ([c61a2d731](https://github.com/debuglebowski/slayzone/commit/c61a2d731))
- **mobile:** Start in the user's last theme, not the default ([4ba168e95](https://github.com/debuglebowski/slayzone/commit/4ba168e95))
- **terminal:** Spawn refusals say why; Doctor checks the computer ([be99aecb2](https://github.com/debuglebowski/slayzone/commit/be99aecb2))
- **terminal:** Doctor checks agent binary + shell on the task's computer ([5c676c8f5](https://github.com/debuglebowski/slayzone/commit/5c676c8f5))
- **chat:** Custom commands run by the CLI, hook output, tool cards ([aec390b8e](https://github.com/debuglebowski/slayzone/commit/aec390b8e))
- **chat:** Approval + prompt cards; pill owns the spawn mode ([2f1fc8209](https://github.com/debuglebowski/slayzone/commit/2f1fc8209))
- **chat:** Never lose a message — process generations, outbox, live/saved events ([c4e83cd9a](https://github.com/debuglebowski/slayzone/commit/c4e83cd9a))
- **hub:** Live chat state, change signals for every task write, startMainAgent ([964b4e8fd](https://github.com/debuglebowski/slayzone/commit/964b4e8fd))
- **mobile:** Phase 0 foundation — Expo Router, all hubs in one list, UI tests ([47f45d76b](https://github.com/debuglebowski/slayzone/commit/47f45d76b))
- **web-shell:** No onboarding ([23bc31ec5](https://github.com/debuglebowski/slayzone/commit/23bc31ec5))
- **chat:** Token streaming and live command output ([c0254e705](https://github.com/debuglebowski/slayzone/commit/c0254e705))
- **chat:** Real interrupt, rewind/fork, sessions picker, TUI hand-off ([8803bb992](https://github.com/debuglebowski/slayzone/commit/8803bb992))
- **settings:** Experimental banner on hubs/computers connections tab ([aa42c7bb4](https://github.com/debuglebowski/slayzone/commit/aa42c7bb4))
- **projects:** Project folder per computer, no path required ([54b22ab33](https://github.com/debuglebowski/slayzone/commit/54b22ab33))
- **chat:** Real attachments, CLI command hints, draft + queue editing ([0155dc913](https://github.com/debuglebowski/slayzone/commit/0155dc913))
- **telemetry:** Hub telemetry switch covers only that hub's data ([d70e348a2](https://github.com/debuglebowski/slayzone/commit/d70e348a2))
- **chat:** Files changed, diff-line comments, keyboard flow ([03cd5cbdb](https://github.com/debuglebowski/slayzone/commit/03cd5cbdb))
- **chat:** Virtual timeline, full history, turn outline ([ce2ebc5d2](https://github.com/debuglebowski/slayzone/commit/ce2ebc5d2))
- **terminal:** Hub keeps pty size, pty.onResize + attach size ([7f004c147](https://github.com/debuglebowski/slayzone/commit/7f004c147))
- **mobile:** Agents, terminal and chat ([0b6ca121f](https://github.com/debuglebowski/slayzone/commit/0b6ca121f))
- **mobile:** Microsoft sign-in via hub redirect + PKCE ([b76871c5e](https://github.com/debuglebowski/slayzone/commit/b76871c5e))
- **mobile:** Artifacts: list, viewers, upload, search ([bdf9d8430](https://github.com/debuglebowski/slayzone/commit/bdf9d8430))
- **mobile:** Projects, computers and hubs ([1488f9eae](https://github.com/debuglebowski/slayzone/commit/1488f9eae))
- **mobile:** Tab bar navigation ([ebcb53068](https://github.com/debuglebowski/slayzone/commit/ebcb53068))

### 🩹 Fixes

- **task:** Failed process Kill/Stop/Restart shows an error toast ([809011bc4](https://github.com/debuglebowski/slayzone/commit/809011bc4))
- **task:** Process Stop/Restart error handling via .catch (biome) ([2e07348ab](https://github.com/debuglebowski/slayzone/commit/2e07348ab))
- **sidebar:** Align tree empty-state text with project name ([1490062a5](https://github.com/debuglebowski/slayzone/commit/1490062a5))
- **app:** Remote login hub /trpc — desktop sockets carry no Origin ([77ccd86d7](https://github.com/debuglebowski/slayzone/commit/77ccd86d7))
- **mobile:** Status bar on dark-only themes; Sign out while hub unreachable ([52199557b](https://github.com/debuglebowski/slayzone/commit/52199557b))
- **api:** Classify chat.testSetWatchdogTimings in the access policies ([a3680d655](https://github.com/debuglebowski/slayzone/commit/a3680d655))
- **settings:** Web sessions skip refused settings-changed stream ([86c6f446e](https://github.com/debuglebowski/slayzone/commit/86c6f446e))
- **renderer-app:** No dead end at zero projects ([dd08a6923](https://github.com/debuglebowski/slayzone/commit/dd08a6923))
- **projects:** Older hub without placements → use its path ([236d99d92](https://github.com/debuglebowski/slayzone/commit/236d99d92))
- **computers:** Renderer-safe DEFAULT_LOCAL_COMPUTER_NAME import ([e34b9e888](https://github.com/debuglebowski/slayzone/commit/e34b9e888))
- **tabs:** Close a task tab only once its own hub has answered ([ac7e065df](https://github.com/debuglebowski/slayzone/commit/ac7e065df))
- **projects:** Upgrade keeps every folder; gone folder shows old message ([6c7e20d1e](https://github.com/debuglebowski/slayzone/commit/6c7e20d1e))

### 🏡 Chore

- **nix:** Update sources to 0.36.2 ([9d8e1bb34](https://github.com/debuglebowski/slayzone/commit/9d8e1bb34))
- **lint:** Eslint ignores gitignored logs/ scratch dirs ([f3438fc3b](https://github.com/debuglebowski/slayzone/commit/f3438fc3b))

### ✅ Tests

- **computer:** Gh.exec test uses a stand-in gh, not the machine's ([fdbaccf31](https://github.com/debuglebowski/slayzone/commit/fdbaccf31))
- **e2e:** 104 option-as-meta retries instead of failing at 5s ([0e3dd6983](https://github.com/debuglebowski/slayzone/commit/0e3dd6983))
- **db-migrations:** V51 migration test rewritten and registered ([70cf2990d](https://github.com/debuglebowski/slayzone/commit/70cf2990d))
- Three load-sensitive unit tests no longer depend on timing luck ([5daa1db3f](https://github.com/debuglebowski/slayzone/commit/5daa1db3f))
- **chat:** Fake Claude CLI + e2e chat safety net ([7410cd811](https://github.com/debuglebowski/slayzone/commit/7410cd811))
- **platform:** Spawn-helper paths joined with the host separator ([d83869168](https://github.com/debuglebowski/slayzone/commit/d83869168))
- **e2e:** Upgrade from 0.36.2 keeps every project folder ([9f50f4f01](https://github.com/debuglebowski/slayzone/commit/9f50f4f01))

### 🎨 Styles

- Biome format two origin tests from 77ccd86d7 ([c04d22a8a](https://github.com/debuglebowski/slayzone/commit/c04d22a8a))
- Biome format chat transport robustness test ([38afc5f99](https://github.com/debuglebowski/slayzone/commit/38afc5f99))

### ❤️ Contributors

- Debuglebowski

## v0.36.2

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.36.1...v0.36.2)

### 🚀 Enhancements

- **transport:** Router-agnostic client runtime + typed views ([90369588e](https://github.com/debuglebowski/slayzone/commit/90369588e))
- **trpc-server:** Nested partial slice assertion (IsMountedSlice) ([a7297b664](https://github.com/debuglebowski/slayzone/commit/a7297b664))
- **transport:** TrpcBootFor, router-typed boot for apps ([f71171b1d](https://github.com/debuglebowski/slayzone/commit/f71171b1d))
- **hub:** SLAYZONE_HUB_ENABLE_TELEMETRY=0 turns off PostHog + Convex ([#166](https://github.com/debuglebowski/slayzone/pull/166))

### 🔥 Performance

- **task:** UseSharedCardHeights compiles under React Compiler ([090666bbc](https://github.com/debuglebowski/slayzone/commit/090666bbc))

### 🩹 Fixes

- **ci:** Run electron-builder via node — pnpm 12 exec refused posix-stripped Windows tree ([40b2f5b9d](https://github.com/debuglebowski/slayzone/commit/40b2f5b9d))
- **search:** Fresh palette state per open; file list cached per project ([f5bed1397](https://github.com/debuglebowski/slayzone/commit/f5bed1397))
- **browser:** Find clears highlights on the tab it ran in, not the new tab ([f47ce446a](https://github.com/debuglebowski/slayzone/commit/f47ce446a))
- **chat:** Reload on same tab no longer duplicates timeline; loading shown from first frame ([fdbadf5bc](https://github.com/debuglebowski/slayzone/commit/fdbadf5bc))
- **ci:** Tell electron-builder it runs under pnpm — mac node-pty couldn't spawn ([324dd9949](https://github.com/debuglebowski/slayzone/commit/324dd9949))
- **hub:** Busy hub no longer read as absent by discovery / port-claim ([49353f0c7](https://github.com/debuglebowski/slayzone/commit/49353f0c7))
- **platform:** Keep late ps snapshot in event-loop stall report ([7b78da941](https://github.com/debuglebowski/slayzone/commit/7b78da941))
- **e2e:** Stop pending viewState write before resetApp wipe ([0a4b27acc](https://github.com/debuglebowski/slayzone/commit/0a4b27acc))
- **ai-config:** Marketplace link one-shot ends with its visit ([3a76109cf](https://github.com/debuglebowski/slayzone/commit/3a76109cf))
- **app-shell:** Explode mode decided while rendering ([f4fe84073](https://github.com/debuglebowski/slayzone/commit/f4fe84073))
- **home:** Panels never shown for the wrong project ([61093c5e9](https://github.com/debuglebowski/slayzone/commit/61093c5e9))
- **usage-analytics:** Default agent shown from the first frame ([b68c66fce](https://github.com/debuglebowski/slayzone/commit/b68c66fce))
- **markdown:** Never paint the previous mermaid diagram ([35a862d0c](https://github.com/debuglebowski/slayzone/commit/35a862d0c))
- **test:** Hub staleness scan points at api/src after server move ([cc07658ef](https://github.com/debuglebowski/slayzone/commit/cc07658ef))
- **task-artifacts:** Keep editor mounted across tab show ([b934e7786](https://github.com/debuglebowski/slayzone/commit/b934e7786))
- **task-artifacts:** Drop stale disk reads on artifact switch ([ef6943d7c](https://github.com/debuglebowski/slayzone/commit/ef6943d7c))
- **file-editor:** Keep caret, scroll and undo across tab switch ([06127d765](https://github.com/debuglebowski/slayzone/commit/06127d765))
- **editor:** Rebuild rich-text editor from the latest text on tab show ([5d1d58159](https://github.com/debuglebowski/slayzone/commit/5d1d58159))
- **editor:** Keep rich-text caret and scroll across tab switch ([979abef70](https://github.com/debuglebowski/slayzone/commit/979abef70))
- **worktrees:** Project General tab drops stale git answers and reads a new project at once ([726194545](https://github.com/debuglebowski/slayzone/commit/726194545))
- **worktrees:** Task General tab polls drop stale answers and read a new target at once ([45ce0aee5](https://github.com/debuglebowski/slayzone/commit/45ce0aee5))
- **worktrees:** Project General tab's git reads bypass the 5s query cache ([f88347248](https://github.com/debuglebowski/slayzone/commit/f88347248))
- **browser:** Click into loading page no longer bounces focus to terminal ([f5af389f3](https://github.com/debuglebowski/slayzone/commit/f5af389f3))
- **lint:** Trpc-deps ignores quoted *Mutation keys ([cb31a2d06](https://github.com/debuglebowski/slayzone/commit/cb31a2d06))
- **terminal:** Drop duplicate zod dep key ([34caf766b](https://github.com/debuglebowski/slayzone/commit/34caf766b))
- **postinstall:** Warn when spawn-helper chmod fails ([aa9538f3c](https://github.com/debuglebowski/slayzone/commit/aa9538f3c))
- **test-panel:** Stable empty categories in TestsTab ([3a423bc0d](https://github.com/debuglebowski/slayzone/commit/3a423bc0d))
- **task-browser:** Drop dead DeviceWebview unmount cleanup ([e8245c2dd](https://github.com/debuglebowski/slayzone/commit/e8245c2dd))
- **tasks:** List view regroups when blocked tasks or blocked/snoozed toggles change ([166c8fe67](https://github.com/debuglebowski/slayzone/commit/166c8fe67))
- Effects reading stale values (exhaustive-deps) ([97fe1f717](https://github.com/debuglebowski/slayzone/commit/97fe1f717))
- **theme:** Scan every shell-rendered package for Tailwind classes ([2303369a8](https://github.com/debuglebowski/slayzone/commit/2303369a8))
- **e2e:** Leaderboard spec names its Convex deployment, not the build's ([bf18d0497](https://github.com/debuglebowski/slayzone/commit/bf18d0497))
- **worktrees:** Project General tab refreshes on file changes, not only on its poll ([5161bbad5](https://github.com/debuglebowski/slayzone/commit/5161bbad5))
- **task:** Processes refresh after a save/run handles failure and stale answers ([05d5aed31](https://github.com/debuglebowski/slayzone/commit/05d5aed31))
- **task:** A pending artifact-selection save is sent, not dropped, on task switch or close ([0e06b3e52](https://github.com/debuglebowski/slayzone/commit/0e06b3e52))
- **task-artifacts:** View mode and find bar survive a tab switch ([e457adee6](https://github.com/debuglebowski/slayzone/commit/e457adee6))
- **cli:** Stored hub target never retargets task terminals ([b792f5740](https://github.com/debuglebowski/slayzone/commit/b792f5740))
- **terminal:** Async focus no longer blurs inline renames; deflake e2e ([40fc2ece1](https://github.com/debuglebowski/slayzone/commit/40fc2ece1))
- **terminal:** Narrow async-focus guard; Start gate via focus handoff ([99829ba9b](https://github.com/debuglebowski/slayzone/commit/99829ba9b))
- **home:** Tests panel shows right after its lab flag is saved ([f7e5b8cc6](https://github.com/debuglebowski/slayzone/commit/f7e5b8cc6))
- **task:** Loop command button appears in open tasks when its lab flag is on ([c15577319](https://github.com/debuglebowski/slayzone/commit/c15577319))
- **cli:** Hub login opens only the hub's own approval page ([bd83ad522](https://github.com/debuglebowski/slayzone/commit/bd83ad522))
- **terminal:** Late tab activation no longer closes an inline rename ([0e7065031](https://github.com/debuglebowski/slayzone/commit/0e7065031))
- **ci:** Green lint + unit on main ([d976abc18](https://github.com/debuglebowski/slayzone/commit/d976abc18))

### 💅 Refactors

- **feedback:** Reset dialog in the open click, not an effect ([cc615342d](https://github.com/debuglebowski/slayzone/commit/cc615342d))
- **platform:** Own Process/UpdateStatus/browser-view types; transport server drops types imports ([7d88ad71e](https://github.com/debuglebowski/slayzone/commit/7d88ad71e))
- **platform:** ElectronBootstrapAPI contract; ElectronAPI extends it ([55de13d17](https://github.com/debuglebowski/slayzone/commit/55de13d17))
- **transport:** Move scopes to transport/shared ([69ceef9d0](https://github.com/debuglebowski/slayzone/commit/69ceef9d0))
- **task:** Apps register artifacts/git panels; task client drops feature imports ([400aef946](https://github.com/debuglebowski/slayzone/commit/400aef946))
- **task:** Artifact store -> task-artifacts; inject worktree adapters; drop deps ([90445523c](https://github.com/debuglebowski/slayzone/commit/90445523c))
- **terminal:** Extract terminal/shared into @slayzone/terminal-contracts ([7e018d353](https://github.com/debuglebowski/slayzone/commit/7e018d353))
- **projects:** Extract projects/shared -> @slayzone/projects-contracts ([a5649d711](https://github.com/debuglebowski/slayzone/commit/a5649d711))
- **db:** Move schema migrations to @slayzone/db-migrations ([46895db78](https://github.com/debuglebowski/slayzone/commit/46895db78))
- **task:** Extract task/shared -> @slayzone/task-contracts ([31b810f6b](https://github.com/debuglebowski/slayzone/commit/31b810f6b))
- **terminal,worktrees:** Import useTheme/useAppearance/Theme from @slayzone/ui ([71553dc91](https://github.com/debuglebowski/slayzone/commit/71553dc91))
- **dialogs:** Move useDialogStore from settings to new @slayzone/dialogs ([f3050cc3a](https://github.com/debuglebowski/slayzone/commit/f3050cc3a))
- **api:** Move transport server half into @slayzone/api ([4daf3a578](https://github.com/debuglebowski/slayzone/commit/4daf3a578))
- **settings:** Derive appearance settings while rendering ([fb068c45c](https://github.com/debuglebowski/slayzone/commit/fb068c45c))
- **trpc-server:** Move tRPC builders + gate chain below domains ([5456d9ad4](https://github.com/debuglebowski/slayzone/commit/5456d9ad4))
- **projects:** Apps register tags settings tab; projects drops settings dep ([206c9b7f7](https://github.com/debuglebowski/slayzone/commit/206c9b7f7))
- **tabs-state:** Move useTabStore from settings to new @slayzone/tabs-state ([a356c05a5](https://github.com/debuglebowski/slayzone/commit/a356c05a5))
- **task,tasks:** Import useTheme/useAppearance from @slayzone/ui ([ca6cc331c](https://github.com/debuglebowski/slayzone/commit/ca6cc331c))
- **task-artifacts,task-browser,task-terminals:** UseTheme/useAppearance from @slayzone/ui ([8edc5c315](https://github.com/debuglebowski/slayzone/commit/8edc5c315))
- **history:** Move history router into @slayzone/history/server ([8a60620b0](https://github.com/debuglebowski/slayzone/commit/8a60620b0))
- **agent-turns:** Move agentTurns router into @slayzone/agent-turns/server ([afdca37d3](https://github.com/debuglebowski/slayzone/commit/afdca37d3))
- **agent-turns:** Move agentPrompts router into @slayzone/agent-turns/server ([39cb3f6ac](https://github.com/debuglebowski/slayzone/commit/39cb3f6ac))
- **task:** Move agentSessions router into @slayzone/task/server ([e36ff614c](https://github.com/debuglebowski/slayzone/commit/e36ff614c))
- **feedback:** Move feedback router into @slayzone/feedback/server ([aa31f359e](https://github.com/debuglebowski/slayzone/commit/aa31f359e))
- **task:** Move template router into @slayzone/task/server ([977964d02](https://github.com/debuglebowski/slayzone/commit/977964d02))
- **projects:** Move project-groups router into @slayzone/projects/server ([ae9978842](https://github.com/debuglebowski/slayzone/commit/ae9978842))
- **task-terminals:** Move task-terminals router into @slayzone/task-terminals/server ([a91616dd3](https://github.com/debuglebowski/slayzone/commit/a91616dd3))
- **telemetry:** Move telemetry router + events registry into domain ([b6bcf37bf](https://github.com/debuglebowski/slayzone/commit/b6bcf37bf))
- **terminal:** Move agentLifecycle router + events registry into terminal ([5dc8cf7d3](https://github.com/debuglebowski/slayzone/commit/5dc8cf7d3))
- **processes:** Move processes router + deps registry into domain ([596636bd7](https://github.com/debuglebowski/slayzone/commit/596636bd7))
- **tags:** Own tags router; client typed via typedTrpc<TagsMounts> ([9cb6184b8](https://github.com/debuglebowski/slayzone/commit/9cb6184b8))
- **test-panel:** Own testPanel router; client typed via typedTrpc<TestPanelMounts> ([dc15ded88](https://github.com/debuglebowski/slayzone/commit/dc15ded88))
- **agent-turns:** AgentTurnsMounts + app slice; client typed via typedTrpc<AgentTurnsMounts> ([145339c8e](https://github.com/debuglebowski/slayzone/commit/145339c8e))
- **feedback:** Export FeedbackMounts; api asserts its app slice ([1c5f5146b](https://github.com/debuglebowski/slayzone/commit/1c5f5146b))
- **history:** Export HistoryMounts; api asserts its app slice ([b2dd46874](https://github.com/debuglebowski/slayzone/commit/b2dd46874))
- **task:** Export AgentSessionsMounts + TemplateMounts; api asserts their app slices ([cecdc6956](https://github.com/debuglebowski/slayzone/commit/cecdc6956))
- **projects:** Export ProjectGroupsMounts; api asserts its app slice ([662de04a3](https://github.com/debuglebowski/slayzone/commit/662de04a3))
- **task-terminals:** Export TaskTerminalsMounts; api asserts its app slice ([7f4c074b9](https://github.com/debuglebowski/slayzone/commit/7f4c074b9))
- **telemetry:** Export TelemetryMounts; api asserts its app slice ([947301d19](https://github.com/debuglebowski/slayzone/commit/947301d19))
- **terminal:** Export AgentLifecycleMounts; api asserts its app slice ([9cc8da141](https://github.com/debuglebowski/slayzone/commit/9cc8da141))
- **processes:** Export ProcessesMounts; api asserts its app slice ([c5fabd1b9](https://github.com/debuglebowski/slayzone/commit/c5fabd1b9))
- **settings:** Move settings router + write gate into domain ([d596b176a](https://github.com/debuglebowski/slayzone/commit/d596b176a))
- **task:** Own task router + deps registry; TaskMounts ([06bd07c01](https://github.com/debuglebowski/slayzone/commit/06bd07c01))
- **projects:** Own projects router; ProjectsMounts ([dfc04d6e6](https://github.com/debuglebowski/slayzone/commit/dfc04d6e6))
- **worktrees:** Own worktrees router; WorktreesMounts ([7f2c704f6](https://github.com/debuglebowski/slayzone/commit/7f2c704f6))
- **terminal:** Own pty + chat routers and their deps registries ([4a22ccfea](https://github.com/debuglebowski/slayzone/commit/4a22ccfea))
- Hook deps stable without React Compiler ([f49cecffd](https://github.com/debuglebowski/slayzone/commit/f49cecffd))
- **lint:** Drop unnecessary hook deps (exhaustive-deps) ([1590dd1c4](https://github.com/debuglebowski/slayzone/commit/1590dd1c4))
- **lint:** Statically checkable deps in DeviceWebview + useSharedCardHeights ([9c66749be](https://github.com/debuglebowski/slayzone/commit/9c66749be))
- **task-artifacts:** Own artifacts router; ArtifactsMounts ([12ebbba62](https://github.com/debuglebowski/slayzone/commit/12ebbba62))
- **automations:** Own automations router; AutomationsMounts ([44020fa3e](https://github.com/debuglebowski/slayzone/commit/44020fa3e))
- **ai-config:** Own aiConfig router; AiConfigMounts ([7b8a568fa](https://github.com/debuglebowski/slayzone/commit/7b8a568fa))
- **integrations:** Own integrations router; IntegrationsMounts ([112b1d47d](https://github.com/debuglebowski/slayzone/commit/112b1d47d))
- **file-editor:** Move fileEditor router + workspace registry into domain ([ec60fe757](https://github.com/debuglebowski/slayzone/commit/ec60fe757))
- **file-editor:** Move workspace router into domain ([4fb6f818d](https://github.com/debuglebowski/slayzone/commit/4fb6f818d))
- **diagnostics:** Move diagnostics router into domain ([2dddc6565](https://github.com/debuglebowski/slayzone/commit/2dddc6565))
- **search:** Type trpc client against FileEditorMounts ([b9b37fb87](https://github.com/debuglebowski/slayzone/commit/b9b37fb87))
- **api:** Split app router into owner packages, same paths ([064016bc7](https://github.com/debuglebowski/slayzone/commit/064016bc7))
- **clients:** Domain views for app-shell, feedback, onboarding, leaderboard, agent-panels, worktrees ([2015bd7fc](https://github.com/debuglebowski/slayzone/commit/2015bd7fc))
- **lint:** Destructure useMutation fns in memo deps (exhaustive-deps) ([3de6953dd](https://github.com/debuglebowski/slayzone/commit/3de6953dd))
- **lint:** Complete memo deps for stable refs, setters, constants ([2d29a6a56](https://github.com/debuglebowski/slayzone/commit/2d29a6a56))
- **lint:** Stable handlers captured by memoized values (exhaustive-deps) ([489838231](https://github.com/debuglebowski/slayzone/commit/489838231))
- **lint:** Name stable effect deps (exhaustive-deps) ([fd86f21e0](https://github.com/debuglebowski/slayzone/commit/fd86f21e0))
- **lint:** Effect events for deliberate effect deps (exhaustive-deps) ([cb224a2b8](https://github.com/debuglebowski/slayzone/commit/cb224a2b8))
- **settings:** Settings server → base pkg @slayzone/settings-core ([29295544f](https://github.com/debuglebowski/slayzone/commit/29295544f))
- **usage-analytics:** UsageAnalytics router → usage-analytics/server ([ae8a299bf](https://github.com/debuglebowski/slayzone/commit/ae8a299bf))
- **host-capabilities:** Menu router + menu event bus → host-capabilities ([edc221654](https://github.com/debuglebowski/slayzone/commit/edc221654))
- **notify:** Notify router + bus + coalescer → base pkg @slayzone/notify ([6ac5b0da3](https://github.com/debuglebowski/slayzone/commit/6ac5b0da3))
- **computers:** Computers router → @slayzone/computers/server ([9138dea7f](https://github.com/debuglebowski/slayzone/commit/9138dea7f))
- **settings:** App.exportImport router → @slayzone/settings ([2c4f10321](https://github.com/debuglebowski/slayzone/commit/2c4f10321))
- **diff-view:** Move DiffView out of worktrees, drop task-terminals→worktrees ([2772c672c](https://github.com/debuglebowski/slayzone/commit/2772c672c))
- **integrations:** Own project-settings integrations tab, register via ProjectSettingsTabs ([9a0356504](https://github.com/debuglebowski/slayzone/commit/9a0356504))
- **worktrees:** Own useDetectedRepos, inject into project settings + task page ([d7af62f04](https://github.com/debuglebowski/slayzone/commit/d7af62f04))
- **integrations:** Own ExternalSyncCard, inject into task page via TaskPanels ([0387c323d](https://github.com/debuglebowski/slayzone/commit/0387c323d))
- **task-browser:** Invert task.* calls via BrowserTaskSource ([d5d4defc3](https://github.com/debuglebowski/slayzone/commit/d5d4defc3))
- **task-terminals:** UseTaskSessions contract, task registers agentSessions hook ([4502e5546](https://github.com/debuglebowski/slayzone/commit/4502e5546))
- **terminal:** Hibernated-session ids via app-registered source ([5ada1115b](https://github.com/debuglebowski/slayzone/commit/5ada1115b))
- **terminal:** File links open via app.shell.openPath ([f3f8f1352](https://github.com/debuglebowski/slayzone/commit/f3f8f1352))
- **editor:** Invert artifact upload via registerArtifactUploader ([5311cfae6](https://github.com/debuglebowski/slayzone/commit/5311cfae6))
- **file-editor:** Client on own typed tRPC view ([b1db77d48](https://github.com/debuglebowski/slayzone/commit/b1db77d48))
- **home:** Client on own typed tRPC view ([7671ee7e8](https://github.com/debuglebowski/slayzone/commit/7671ee7e8))
- **task-artifacts:** Client on own typed tRPC view ([b0bc81266](https://github.com/debuglebowski/slayzone/commit/b0bc81266))
- **task-browser:** Client on own typed tRPC view ([d5f571712](https://github.com/debuglebowski/slayzone/commit/d5f571712))
- **projects:** Client on own typed tRPC view ([075aa7109](https://github.com/debuglebowski/slayzone/commit/075aa7109))
- **tasks:** Client on own typed tRPC view; ResolvedHub.ws runtime-typed ([39a22dec3](https://github.com/debuglebowski/slayzone/commit/39a22dec3))
- **terminal:** Client on own typed tRPC view ([9d2021708](https://github.com/debuglebowski/slayzone/commit/9d2021708))
- **tabs-state:** Own typed tRPC view ([5a2565aa6](https://github.com/debuglebowski/slayzone/commit/5a2565aa6))
- **task-terminals:** Client on own typed tRPC view ([4d55e1eed](https://github.com/debuglebowski/slayzone/commit/4d55e1eed))
- **task:** Client on own typed view ([0a974d1b5](https://github.com/debuglebowski/slayzone/commit/0a974d1b5))
- **settings:** Client on own typed view ([740b64678](https://github.com/debuglebowski/slayzone/commit/740b64678))
- **automations:** Client calls through own typed tRPC view ([a612e0e2f](https://github.com/debuglebowski/slayzone/commit/a612e0e2f))
- **ai-config:** Client calls through own typed tRPC view ([b6365809a](https://github.com/debuglebowski/slayzone/commit/b6365809a))
- **telemetry:** Client calls through own typed tRPC view ([839bdadc3](https://github.com/debuglebowski/slayzone/commit/839bdadc3))
- **usage-analytics:** Client calls through own typed tRPC view ([c1b6560a7](https://github.com/debuglebowski/slayzone/commit/c1b6560a7))
- **transport:** HubCapabilities reads hub.describe via structural type ([3c1d6ecc7](https://github.com/debuglebowski/slayzone/commit/3c1d6ecc7))
- **transport:** CreateTrpcTest generic over router ([50e6d7b1e](https://github.com/debuglebowski/slayzone/commit/50e6d7b1e))
- **app:** Own trpcFor<AppRouter> view + typed boot ([a42df4e50](https://github.com/debuglebowski/slayzone/commit/a42df4e50))
- **renderer-app:** Own trpcFor<AppRouter> view, depend on api ([51c791ae9](https://github.com/debuglebowski/slayzone/commit/51c791ae9))
- **web-shell:** Own typed boot, AppRouter from api ([36d09e22a](https://github.com/debuglebowski/slayzone/commit/36d09e22a))
- **apps:** App views export only the names they call ([97b79a43d](https://github.com/debuglebowski/slayzone/commit/97b79a43d))
- **transport:** Drop whole-app view and @slayzone/api dep ([e3a8906ec](https://github.com/debuglebowski/slayzone/commit/e3a8906ec))
- Move cycle-parked types out of platform to their owners ([73a2808ff](https://github.com/debuglebowski/slayzone/commit/73a2808ff))
- **task:** Derive ProcessesPanel types from @slayzone/processes/shared ([6f95a065a](https://github.com/debuglebowski/slayzone/commit/6f95a065a))
- **app:** Local computer supervisor reuses platform LocalComputerStatus ([8b18fb7eb](https://github.com/debuglebowski/slayzone/commit/8b18fb7eb))
- **scripts:** Share workspace package discovery ([d5fe4c289](https://github.com/debuglebowski/slayzone/commit/d5fe4c289))
- **db:** Co-locate TxnRegistry augmentations, drop cross-package tsconfig includes ([839c08726](https://github.com/debuglebowski/slayzone/commit/839c08726))
- **leaderboard:** Convex deployment as ConvexAuthBootstrap prop ([2588d109a](https://github.com/debuglebowski/slayzone/commit/2588d109a))
- **hub-auth:** One hub sign-in client for desktop, CLI and web ([7b314228b](https://github.com/debuglebowski/slayzone/commit/7b314228b))

### 📖 Documentation

- Why 2 set-state-in-effect sites stay (chat mode drift, conv-id clear) ([083b0d14d](https://github.com/debuglebowski/slayzone/commit/083b0d14d))
- Point fork-search-palette plan at @slayzone/task-contracts ([47997d43c](https://github.com/debuglebowski/slayzone/commit/47997d43c))
- Point architecture + fork README at @slayzone/api ([16a9a43e4](https://github.com/debuglebowski/slayzone/commit/16a9a43e4))
- **transport,trpc-server:** Nested app.* mounts ([a19ee3bc2](https://github.com/debuglebowski/slayzone/commit/a19ee3bc2))
- **platform:** Say why hub-registry, local-computer-status, bootstrap contract stay ([e348eb44d](https://github.com/debuglebowski/slayzone/commit/e348eb44d))

### 🏡 Chore

- Drop settings/transport/usage-analytics -> types deps ([e1c034eb6](https://github.com/debuglebowski/slayzone/commit/e1c034eb6))
- **nix:** Update sources to 0.36.1 ([c0314a051](https://github.com/debuglebowski/slayzone/commit/c0314a051))
- **lint:** Eslint warning cap 13 -> 3 ([8105961b1](https://github.com/debuglebowski/slayzone/commit/8105961b1))
- **trpc-server:** Add to server guards + architecture map ([17b78a4f8](https://github.com/debuglebowski/slayzone/commit/17b78a4f8))
- **lint:** Every react-hooks rule is an error; eslint warning cap 0 ([95f550789](https://github.com/debuglebowski/slayzone/commit/95f550789))
- Regenerate cycle baseline after combined router moves ([28522a2d9](https://github.com/debuglebowski/slayzone/commit/28522a2d9))
- **lint:** Exhaustive-deps via react-hooks, not biome ([02d572adb](https://github.com/debuglebowski/slayzone/commit/02d572adb))
- **ui:** Document lazyWithPreload any bound (mirrors React.lazy) ([7290d16ad](https://github.com/debuglebowski/slayzone/commit/7290d16ad))
- **lint:** NoExplicitAny warn -> error (count 0) ([13a8655c8](https://github.com/debuglebowski/slayzone/commit/13a8655c8))
- **lint:** Explain deliberate empty blocks ([009d0f67a](https://github.com/debuglebowski/slayzone/commit/009d0f67a))
- **lint:** NoEmptyBlockStatements warn -> error ([a5d86ff30](https://github.com/debuglebowski/slayzone/commit/a5d86ff30))
- **lint:** Drop stale eslint-disables, error on unused directives ([d552a6494](https://github.com/debuglebowski/slayzone/commit/d552a6494))
- **lint:** Exhaustive-deps cap 90 -> 39 (memo deps at 0) ([302c72858](https://github.com/debuglebowski/slayzone/commit/302c72858))
- **lint:** Exhaustive-deps error, cap 0 ([4a997b35a](https://github.com/debuglebowski/slayzone/commit/4a997b35a))
- Workspace-cycles baseline for projects/tasks view deps ([a8deb0a12](https://github.com/debuglebowski/slayzone/commit/a8deb0a12))
- Workspace-cycles baseline for terminal/tabs-state/task-terminals views (transport->api only) ([e6f306ab0](https://github.com/debuglebowski/slayzone/commit/e6f306ab0))
- Workspace-cycles baseline for automations/usage-analytics -> terminal ([127a09de8](https://github.com/debuglebowski/slayzone/commit/127a09de8))
- Enforce acyclic workspace (lint:workspace-cycles in lint/CI, drop ignoreWorkspaceCycles) ([60f31fae7](https://github.com/debuglebowski/slayzone/commit/60f31fae7))
- **lint:** Biome warnings fail lint (and CI), like ESLint's ([f2fd7e812](https://github.com/debuglebowski/slayzone/commit/f2fd7e812))
- **lint:** Guard hermetic package typecheck inputs (lint:tsconfig-hermetic) ([2f965398e](https://github.com/debuglebowski/slayzone/commit/2f965398e))
- **lint:** Fail lint:theme when a shell renders an unscanned file ([60508e79f](https://github.com/debuglebowski/slayzone/commit/60508e79f))
- **lint:** Tsconfig-hermetic requires non-package inputs in turbo globalDependencies ([681f18c51](https://github.com/debuglebowski/slayzone/commit/681f18c51))
- Pnpm typecheck via Turborepo (per-package cache, transit nodes) ([892059426](https://github.com/debuglebowski/slayzone/commit/892059426))

### ✅ Tests

- Fix integrations worktree adapters, keep-alive resets, backoff timing ([d1ad522b8](https://github.com/debuglebowski/slayzone/commit/d1ad522b8))
- **hub:** Leavers waitFor uses 10s deadline, not 400x5ms ([e822a49cf](https://github.com/debuglebowski/slayzone/commit/e822a49cf))
- **cli:** App-down path no longer needs a free channel port ([cb2bdcdde](https://github.com/debuglebowski/slayzone/commit/cb2bdcdde))
- **e2e:** Renumber artifact editor spec 132 -> 133 ([c5eb01f46](https://github.com/debuglebowski/slayzone/commit/c5eb01f46))
- Mocks cover routers that moved into domains ([3078186d4](https://github.com/debuglebowski/slayzone/commit/3078186d4))
- **settings:** Type hub mocks, drop any ([694f8e7ef](https://github.com/debuglebowski/slayzone/commit/694f8e7ef))
- **e2e:** Type window/perf globals, drop needless any casts ([11caf2398](https://github.com/debuglebowski/slayzone/commit/11caf2398))
- Pin AppearanceProvider + useAgentTurns behaviour ([09e8f3679](https://github.com/debuglebowski/slayzone/commit/09e8f3679))
- **worktrees:** Give branch-graph Host layout effect a [] deps list ([4b4363289](https://github.com/debuglebowski/slayzone/commit/4b4363289))
- Terminal/server mocks serve app.usage router + seam ([4fea58259](https://github.com/debuglebowski/slayzone/commit/4fea58259))
- **hub:** Fix tls-front-end enroll race ([ae58660e7](https://github.com/debuglebowski/slayzone/commit/ae58660e7))
- **task:** TaskDetailPage transport mock serves typedTrpc views ([2d9ef01bc](https://github.com/debuglebowski/slayzone/commit/2d9ef01bc))
- **transport:** Connect tests use local test router, not AppRouter ([0a229bb82](https://github.com/debuglebowski/slayzone/commit/0a229bb82))
- **e2e:** Bug specs for home Tests-panel shortcut + conflict editor live styles ([866b6a358](https://github.com/debuglebowski/slayzone/commit/866b6a358))
- **computer:** Move the hub⇄computer round trips into @slayzone/computer ([362090851](https://github.com/debuglebowski/slayzone/commit/362090851))
- **e2e:** MediaView fit/full controls render on opaque popover surface ([12d053ca7](https://github.com/debuglebowski/slayzone/commit/12d053ca7))
- **e2e:** Launch every app with Convex off unless a spec names one ([6bea4c08e](https://github.com/debuglebowski/slayzone/commit/6bea4c08e))
- **platform:** Deflake event-loop-stall late-snapshot test ([3a7843ab1](https://github.com/debuglebowski/slayzone/commit/3a7843ab1))
- **e2e:** Artifact selection saved on tab close; view state kept on tab show ([2a6b53040](https://github.com/debuglebowski/slayzone/commit/2a6b53040))
- **e2e:** Boot budget back in default suite (2s bar); note 102/104 flakes ([415bd368a](https://github.com/debuglebowski/slayzone/commit/415bd368a))
- **e2e:** Global setup refuses an install whose scripts never ran ([8ca0dd46a](https://github.com/debuglebowski/slayzone/commit/8ca0dd46a))

### 🎨 Styles

- Biome format browser extension spec ([166eb68fe](https://github.com/debuglebowski/slayzone/commit/166eb68fe))
- Biome format 5 files from upstream commits ([b12094082](https://github.com/debuglebowski/slayzone/commit/b12094082))
- Biome format nav-focus-guard test ([c6d5bcbf0](https://github.com/debuglebowski/slayzone/commit/c6d5bcbf0))
- **hub:** Biome format tls-front-end.test ([51c654e68](https://github.com/debuglebowski/slayzone/commit/51c654e68))

### 🤖 CI

- Cache Turborepo typecheck across runs (restore, prune, save from main) ([9f8cabe9d](https://github.com/debuglebowski/slayzone/commit/9f8cabe9d))

### ❤️ Contributors

- Debuglebowski
- Kalle

## v0.36.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.36.0...v0.36.1)

### 🚀 Enhancements

- **sidebar:** Temp-task button + overflow menu in tree project row ([baac0dc87](https://github.com/debuglebowski/slayzone/commit/baac0dc87))
- **computer:** T-27 hardening — local folder limits, local request log, spawn cwd jail (protocol v3) ([#162](https://github.com/debuglebowski/slayzone/pull/162))
- **tabs:** ⌘⌥←/→ switch to adjacent task tab ([59effaa99](https://github.com/debuglebowski/slayzone/commit/59effaa99))
- **shortcuts:** Task-tab keys Ctrl+PgUp/PgDn off macOS ([fdea8ee3f](https://github.com/debuglebowski/slayzone/commit/fdea8ee3f))
- **explode:** Layout control — repack, minimize to tray, drag to swap ([e9278f7ae](https://github.com/debuglebowski/slayzone/commit/e9278f7ae))
- **worktrees:** Auto-detect task PR from branch via gh ([#94](https://github.com/debuglebowski/slayzone/pull/94))
- **terminal:** Log cross-task terminal leaks ([db1a115db](https://github.com/debuglebowski/slayzone/commit/db1a115db))
- **terminal:** Track claude background jobs, show ring on status dot ([ec62684bc](https://github.com/debuglebowski/slayzone/commit/ec62684bc))
- **artifacts:** Clickable links in HTML previews ([011f76fc4](https://github.com/debuglebowski/slayzone/commit/011f76fc4))

### 🔥 Performance

- **app-shell:** Project-path guard skips no-op state writes ([a97d85cea](https://github.com/debuglebowski/slayzone/commit/a97d85cea))
- **task:** Prime detail cache from board state on open ([5e9ab2739](https://github.com/debuglebowski/slayzone/commit/5e9ab2739))
- **e2e:** Reset waits for usable computer, not fixed 600ms ([ddae2b253](https://github.com/debuglebowski/slayzone/commit/ddae2b253))
- **e2e:** Split core into 2 duration-balanced shards ([459d302b0](https://github.com/debuglebowski/slayzone/commit/459d302b0))
- **e2e:** Reset side-car in process, no restart per spec ([69c1d51f2](https://github.com/debuglebowski/slayzone/commit/69c1d51f2))
- **test:** Vitest fs module cache for app + harness runs, resolution-safe key ([18e50b790](https://github.com/debuglebowski/slayzone/commit/18e50b790))
- **e2e:** Balance full suite across 7 procs; perf opt-in ([c512272b0](https://github.com/debuglebowski/slayzone/commit/c512272b0))

### 🩹 Fixes

- **release:** Read changelog from onboarding pkg, fail loudly ([03e70e2eb](https://github.com/debuglebowski/slayzone/commit/03e70e2eb))
- **hub:** Rate-limit the /device sign-in start (T-110) ([#163](https://github.com/debuglebowski/slayzone/pull/163))
- **lint:** Clear react-hooks/immutability (9 → 0), lower eslint cap ([8ce73285b](https://github.com/debuglebowski/slayzone/commit/8ce73285b))
- **lint:** Clear react-hooks/purity (5 → 0), lower eslint cap ([ee40996ff](https://github.com/debuglebowski/slayzone/commit/ee40996ff))
- **lint:** Clear static-components + preserve-manual-memoization (4 → 0) ([ef9eeea48](https://github.com/debuglebowski/slayzone/commit/ef9eeea48))
- **projects:** Lock screen clears on expiry / Unlock early, returns on Re-lock ([3c643aa82](https://github.com/debuglebowski/slayzone/commit/3c643aa82))
- **lint:** App set-state-in-effect (3 → 0) via render-phase adjustment ([e23010ad7](https://github.com/debuglebowski/slayzone/commit/e23010ad7))
- **lint:** Ai-config + settings set-state-in-effect (44 of 52) ([2e926feb2](https://github.com/debuglebowski/slayzone/commit/2e926feb2))
- **lint:** Ui/editor/markdown/agent-panels/misc refs + set-state-in-effect (35 of 53) ([35d90198e](https://github.com/debuglebowski/slayzone/commit/35d90198e))
- **lint:** Projects/task-terminals/task-artifacts/task-browser set-state-in-effect (35 of 57) ([b0cc4d28b](https://github.com/debuglebowski/slayzone/commit/b0cc4d28b))
- **lint:** Task/tasks/terminal/worktrees refs + set-state-in-effect (33 of 51) ([d5e7a747c](https://github.com/debuglebowski/slayzone/commit/d5e7a747c))
- CopyFilesDialog render loop + tRPC mutation objects in hook deps; guard catches any name ([8c5a6dad4](https://github.com/debuglebowski/slayzone/commit/8c5a6dad4))
- Computer closes fs watches on shutdown; AlertDialog content nested in its overlay ([d468275b5](https://github.com/debuglebowski/slayzone/commit/d468275b5))
- **shortcuts:** Cleared global shortcut no longer falls back to default ([49ddb9146](https://github.com/debuglebowski/slayzone/commit/49ddb9146))
- **shortcuts:** Cleared shortcut stored as null, shows Unbound ([dd2199b90](https://github.com/debuglebowski/slayzone/commit/dd2199b90))
- **terminal:** Option-as-Meta setting, auto default ([#103](https://github.com/debuglebowski/slayzone/pull/103))
- **hubs:** Allow registered hub origins in renderer CSP ([#161](https://github.com/debuglebowski/slayzone/pull/161))
- **hubs:** Refuse plaintext ws for non-loopback hubs at probe ([efc4fe328](https://github.com/debuglebowski/slayzone/commit/efc4fe328))
- **shortcuts:** Ctrl as primary modifier off macOS ([065850ec8](https://github.com/debuglebowski/slayzone/commit/065850ec8))
- **ui:** Dialog content nested in its overlay (same reopen race as AlertDialog) ([3cd70e358](https://github.com/debuglebowski/slayzone/commit/3cd70e358))
- Stale-response guards (processes, worktree data, file search, skills, instructions) ([2a41a6511](https://github.com/debuglebowski/slayzone/commit/2a41a6511))
- Stale UI (mention picker, chat card defaults, search scroll, settings tab, extensions modal) ([476b09ffe](https://github.com/debuglebowski/slayzone/commit/476b09ffe))
- **computer:** A supervised computer never outlives its app ([1ab5f48e0](https://github.com/debuglebowski/slayzone/commit/1ab5f48e0))
- **lint:** Pass 2 — ai-config/onboarding/settings set-state-in-effect (6 of 16) ([a195e0e16](https://github.com/debuglebowski/slayzone/commit/a195e0e16))
- **lint:** Pass 2 — app-shell/task/worktrees set-state-in-effect (6 of 16) ([0d38c09a7](https://github.com/debuglebowski/slayzone/commit/0d38c09a7))
- **lint:** Pass 2 — App settings-reopen, use-mobile, terminal modes, automation runs (4 of 15) ([e731630df](https://github.com/debuglebowski/slayzone/commit/e731630df))
- **lint:** Pass 3 — dead ChatPanelHarness, project-path diagnostics bug, header slots via context (31 → 28) ([6f344e002](https://github.com/debuglebowski/slayzone/commit/6f344e002))
- **terminal:** Active Terminals duration never negative ([de148e5e1](https://github.com/debuglebowski/slayzone/commit/de148e5e1))
- **projects:** A new duration lock is enforced after Unlock early / expiry (FLAGGED) ([eb8ed9c86](https://github.com/debuglebowski/slayzone/commit/eb8ed9c86))
- **projects:** ProjectLockScreen compiles again (lockedUntil in handleUnlockEarly deps) ([43533bdc6](https://github.com/debuglebowski/slayzone/commit/43533bdc6))
- Review follow-ups — computer binding rollback, palette fade, watchdog reap order ([b3e6358a9](https://github.com/debuglebowski/slayzone/commit/b3e6358a9))
- **ui:** Sheet content nested in its overlay (same reopen race as Dialog) ([5ff655092](https://github.com/debuglebowski/slayzone/commit/5ff655092))
- **shortcuts:** Modal guard actually detects open dialogs ([#46](https://github.com/debuglebowski/slayzone/pull/46))
- **task:** Web-panel shortcuts need the primary modifier (bare letter toggled them) ([79ca3377e](https://github.com/debuglebowski/slayzone/commit/79ca3377e))
- **hub:** Supervised hub can no longer outlive the app; quit waits for both children ([ea1bbaaa0](https://github.com/debuglebowski/slayzone/commit/ea1bbaaa0))
- **terminal:** Resume sessions for custom providers ([7d2ab051c](https://github.com/debuglebowski/slayzone/commit/7d2ab051c))
- **ui:** Take the modal answer at key press in every window, not only the main app ([24c1bf5e3](https://github.com/debuglebowski/slayzone/commit/24c1bf5e3))
- Give GUI-launched spawns the login-shell PATH ([a05eb903d](https://github.com/debuglebowski/slayzone/commit/a05eb903d))
- **hub:** Web sessions read+save own settings, skip warm pool ([#164](https://github.com/debuglebowski/slayzone/pull/164))
- **hub:** Web sessions get no scope refusals at boot ([eeb052bc4](https://github.com/debuglebowski/slayzone/commit/eeb052bc4))
- **terminal:** Close transcript stream on early exit (hub fd leak) ([0a72c24f6](https://github.com/debuglebowski/slayzone/commit/0a72c24f6))
- **lint:** Group A — tab switch keeps refreshing data, stops resetting UI (9 of 10) ([be85e393d](https://github.com/debuglebowski/slayzone/commit/be85e393d))
- **hub:** Git panel says 'Git unavailable' when git can't start; fd watchdog ([be5999a85](https://github.com/debuglebowski/slayzone/commit/be5999a85))
- **panels:** Fill free space + width-aware settings layout ([#87](https://github.com/debuglebowski/slayzone/pull/87))
- **build:** Electron-vite 6 — main crashed at boot (ESM shim in js-yaml comment) ([f5fed0213](https://github.com/debuglebowski/slayzone/commit/f5fed0213))
- **linux:** Build natives at glibc 2.35 floor + gate it; surface computer load errors ([#165](https://github.com/debuglebowski/slayzone/pull/165))
- **release:** Container-safe temp path for linux asset upload ([1cb0e97a9](https://github.com/debuglebowski/slayzone/commit/1cb0e97a9))
- **task:** Wider settings column breakpoints (2col 860, 3col 1440) ([7632a3c01](https://github.com/debuglebowski/slayzone/commit/7632a3c01))
- **deps:** Restore node-pty patch hash in lockfile ([82f57a578](https://github.com/debuglebowski/slayzone/commit/82f57a578))
- **worktrees:** Custom-dir task syncs its own branch; push uses HEAD ([18390b1e4](https://github.com/debuglebowski/slayzone/commit/18390b1e4))
- **ci:** Allowlist process-tree hub import; host-independent lfs test ([9d8dc6a6c](https://github.com/debuglebowski/slayzone/commit/9d8dc6a6c))
- **worktrees:** Linked PR via useQuery, not setState in effect ([b2b52d2fb](https://github.com/debuglebowski/slayzone/commit/b2b52d2fb))
- E2e failures from full-suite run — prune runtime dirs, cmdk default, pty live check ([10721cab5](https://github.com/debuglebowski/slayzone/commit/10721cab5))
- **hub:** Repair composition.ts mangled by in-process reset commit ([e7c7d9bcf](https://github.com/debuglebowski/slayzone/commit/e7c7d9bcf))
- **terminal:** Leak-detector interval via useVisibleInterval ([2677f1e0b](https://github.com/debuglebowski/slayzone/commit/2677f1e0b))
- **ci:** Format 30 files; restore split assertion; classify pty.testWarmStatus ([2429b011c](https://github.com/debuglebowski/slayzone/commit/2429b011c))
- **ci:** Drop uncommitted getUntrackedFileDiffs policy entry; format 4 files ([1d78abf79](https://github.com/debuglebowski/slayzone/commit/1d78abf79))
- **ci:** Mark pty.testWarmStatus in owner-policy ([28eb49568](https://github.com/debuglebowski/slayzone/commit/28eb49568))
- **ci:** Age check reads both pnpm 11+ lockfile documents ([dab75fb3c](https://github.com/debuglebowski/slayzone/commit/dab75fb3c))
- Run packaged app + hub with NODE_ENV=production ([56c1c56dd](https://github.com/debuglebowski/slayzone/commit/56c1c56dd))
- **app:** Set NODE_ENV in a bootstrap entry before main loads ([97ad14150](https://github.com/debuglebowski/slayzone/commit/97ad14150))
- **integrations:** Never let NODE_ENV=test unlock plaintext credentials ([9986abff5](https://github.com/debuglebowski/slayzone/commit/9986abff5))
- **ui:** Label background state "Subagents working" ([0e23673e5](https://github.com/debuglebowski/slayzone/commit/0e23673e5))
- **e2e:** Reaper spares concurrent runs' live apps; pty exists = live ([467fa8c8f](https://github.com/debuglebowski/slayzone/commit/467fa8c8f))
- **worktrees:** Git panel slow/flaky — cut git fan-out, push refresh, keep diff fresh ([0a3471898](https://github.com/debuglebowski/slayzone/commit/0a3471898))
- **e2e:** In-process reset re-publishes server_port; re-record core weights ([9d7065253](https://github.com/debuglebowski/slayzone/commit/9d7065253))
- **worktrees:** Stop git-status refresh loop; useStablePoll no forked timers ([181d5a396](https://github.com/debuglebowski/slayzone/commit/181d5a396))
- **ci:** Load-independent flush-on-exit test; window-api lint w/o rg ([b988426ff](https://github.com/debuglebowski/slayzone/commit/b988426ff))
- **lint:** Search errors fail gates loudly, never read as clean ([ba6fce73a](https://github.com/debuglebowski/slayzone/commit/ba6fce73a))
- **app:** App window never navigates to a website ([4a4a83abf](https://github.com/debuglebowski/slayzone/commit/4a4a83abf))
- **terminal:** Don't auto-restore archived tasks' agents on boot ([7ab9fc9f6](https://github.com/debuglebowski/slayzone/commit/7ab9fc9f6))
- **idle-close:** Run idle sweep in hub — auto-close never fired ([ca64197c4](https://github.com/debuglebowski/slayzone/commit/ca64197c4))
- **worktrees:** Git panel switches to Conflicts/Changes when the merge state starts, not on every tab return ([41a97724c](https://github.com/debuglebowski/slayzone/commit/41a97724c))
- **worktrees:** Git panel fallback tab is display-only, never saved ([a38b9d6e0](https://github.com/debuglebowski/slayzone/commit/a38b9d6e0))
- **worktrees:** Git panel saves its tab once per real change ([97d2a4f23](https://github.com/debuglebowski/slayzone/commit/97d2a4f23))
- **task:** Opening the closed git panel with ⌘G / ⇧⌘G / ⌘K saves its tab ([f7eb71434](https://github.com/debuglebowski/slayzone/commit/f7eb71434))
- **task-artifacts:** An overtaken search run no longer sticks "Searching…" ([15b6c09ba](https://github.com/debuglebowski/slayzone/commit/15b6c09ba))
- **cli:** Create fails fast when unsupervised hub/computer exits; refuse --bind :0 ([a595a53f0](https://github.com/debuglebowski/slayzone/commit/a595a53f0))
- **task-artifacts:** Artifact selection no longer jumps back on a quick tab switch ([2e0d1f3cf](https://github.com/debuglebowski/slayzone/commit/2e0d1f3cf))
- **task-artifacts:** Collapsed search groups stay collapsed on tab return ([7b78f9911](https://github.com/debuglebowski/slayzone/commit/7b78f9911))
- **task:** History and processes panels show an error with Retry instead of loading forever ([fa6a9c3e2](https://github.com/debuglebowski/slayzone/commit/fa6a9c3e2))
- **worktrees:** Branch graph drops answers for the previous project and loads the new one at once ([b23663967](https://github.com/debuglebowski/slayzone/commit/b23663967))
- **terminal:** Reload no longer wakes sleeping agents in instant mode ([310b3ea48](https://github.com/debuglebowski/slayzone/commit/310b3ea48))

### 💅 Refactors

- **ui:** One depsChanged/useDepsChanged in @slayzone/ui ([09a978627](https://github.com/debuglebowski/slayzone/commit/09a978627))
- **worktrees:** Fetch linked PR with useQuery ([e5c158599](https://github.com/debuglebowski/slayzone/commit/e5c158599))
- **usage-analytics:** Own LocalLeaderboard types, drop @slayzone/types import ([659e23c67](https://github.com/debuglebowski/slayzone/commit/659e23c67))
- **settings:** Backup types → settings/shared, DiagnosticsConfig → diagnostics/shared ([d2115b8e6](https://github.com/debuglebowski/slayzone/commit/d2115b8e6))
- **platform:** Own HubEntry/HubKind/LocalComputerStatus types ([d453a8f79](https://github.com/debuglebowski/slayzone/commit/d453a8f79))
- **ui:** Own useTheme + Theme types; file-editor drops settings dep ([d4df693f1](https://github.com/debuglebowski/slayzone/commit/d4df693f1))
- **task:** Derive integration types from tRPC client; drop integrations dep ([89a5e9293](https://github.com/debuglebowski/slayzone/commit/89a5e9293))
- **terminal:** Inject TaskSessionStore; terminal drops task dep ([fc847fc39](https://github.com/debuglebowski/slayzone/commit/fc847fc39))

### 🏡 Chore

- **nix:** Update sources to 0.36.0 ([008f2c049](https://github.com/debuglebowski/slayzone/commit/008f2c049))
- **lint:** React-compiler ratchet also scans renderer-app ([6e422ae73](https://github.com/debuglebowski/slayzone/commit/6e422ae73))
- Remove verified dead code (integration wizard, useProviderData, dup use-mobile, pending-prompt plumbing) ([90f03c898](https://github.com/debuglebowski/slayzone/commit/90f03c898))
- **lint:** React-hooks/refs cleared to 0 → error ([dc1ecf2ff](https://github.com/debuglebowski/slayzone/commit/dc1ecf2ff))
- **lint:** Cap 46 → 47 for upstream App.tsx settings-reopen effect ([#161](https://github.com/debuglebowski/slayzone/pull/161))
- Dead-code sweep 2 — unmounted AI-config tab subtree, ProjectContextTree, useWhatNext, unused PtyContext API ([cde723ae5](https://github.com/debuglebowski/slayzone/commit/cde723ae5))
- Dead-code sweep 3 — ProjectSkills, ContextFilesPanel, never-sent AI-config section plumbing ([df323a222](https://github.com/debuglebowski/slayzone/commit/df323a222))
- Make run-all.sh executable ([f73d5d814](https://github.com/debuglebowski/slayzone/commit/f73d5d814))
- Format login-shell-path files (fixes main CI Lint) ([c13385a24](https://github.com/debuglebowski/slayzone/commit/c13385a24))
- **lint:** Eslint cap 28 → 19 (missed from be85e393d) ([57943403a](https://github.com/debuglebowski/slayzone/commit/57943403a))
- Format knip.json (fixes main CI Lint) ([77e040e50](https://github.com/debuglebowski/slayzone/commit/77e040e50))
- **ci:** Bump GitHub Actions to node24 majors ([22812b0f2](https://github.com/debuglebowski/slayzone/commit/22812b0f2))
- **ci:** Bump GitHub actions ([d8bcb3db2](https://github.com/debuglebowski/slayzone/commit/d8bcb3db2))
- **lint:** Allowlist process-tree.ts in hub exec-imports check ([7497d3497](https://github.com/debuglebowski/slayzone/commit/7497d3497))
- Format task-terminals.test.ts (fixes main CI Lint) ([1c5aae184](https://github.com/debuglebowski/slayzone/commit/1c5aae184))
- Add workspace package cycle check w/ shrink-only baseline ([330a86f70](https://github.com/debuglebowski/slayzone/commit/330a86f70))

### ✅ Tests

- **hub:** Secrets-at-rest speaks computer protocol v3 (CI unit-tests red since #162) ([#162](https://github.com/debuglebowski/slayzone/issues/162))
- **task:** CreateTaskDialog mock provides the shortcut helpers (CI unit-tests red since 065850ec8) ([768a5b246](https://github.com/debuglebowski/slayzone/commit/768a5b246))
- Run jsdom suites through the React Compiler, exactly as the renderer ships ([6da471f8b](https://github.com/debuglebowski/slayzone/commit/6da471f8b))
- **ai-config:** Inert getTrpcClient in state-sync-hooks mock ([fa8a351c8](https://github.com/debuglebowski/slayzone/commit/fa8a351c8))
- **e2e:** Tab switch keeps history/processes fresh and user state (group A) ([917f66fd0](https://github.com/debuglebowski/slayzone/commit/917f66fd0))
- Run node harness suites in one parallel vitest run ([72173ec50](https://github.com/debuglebowski/slayzone/commit/72173ec50))
- **e2e:** Replace 24 fixed sleeps with condition waits ([667a3ed1c](https://github.com/debuglebowski/slayzone/commit/667a3ed1c))
- **computer:** Isolate login-shell-path test from system gh/git-lfs ([6a0759466](https://github.com/debuglebowski/slayzone/commit/6a0759466))
- Run unit suites in 2 concurrent lanes; strip vitest test env ([513901550](https://github.com/debuglebowski/slayzone/commit/513901550))
- **artifacts:** Modifier-click link e2e for PDF + HTML ([1118bc12a](https://github.com/debuglebowski/slayzone/commit/1118bc12a))
- **computer:** Fs watch tests wait until the watch is live ([dc2acf1bd](https://github.com/debuglebowski/slayzone/commit/dc2acf1bd))
- **worktrees:** Cover listBranchesDetailed fallback for git < 2.41 ([a2adecc29](https://github.com/debuglebowski/slayzone/commit/a2adecc29))
- Make 3 suites independent of parallel runs and CPU load ([6880662e0](https://github.com/debuglebowski/slayzone/commit/6880662e0))
- **e2e:** ⌘G / ⇧⌘G open, switch and close on the git tab shown ([e83876c76](https://github.com/debuglebowski/slayzone/commit/e83876c76))
- **hub:** End break-glass boot session via end command, not 1m TTL wait ([4ea843aa2](https://github.com/debuglebowski/slayzone/commit/4ea843aa2))
- **app:** Split sidecar supervisor suite so real-hub deadlines run in parallel ([2c4e343ca](https://github.com/debuglebowski/slayzone/commit/2c4e343ca))
- **e2e:** Artifact selection and collapsed search groups survive a tab switch ([c4a909062](https://github.com/debuglebowski/slayzone/commit/c4a909062))
- **e2e:** Skip browser extension spec (feature unused) ([101ae0e39](https://github.com/debuglebowski/slayzone/commit/101ae0e39))

### 🎨 Styles

- Biome-format release scripts (unblocks CI lint:format) ([e8cdba78e](https://github.com/debuglebowski/slayzone/commit/e8cdba78e))

### 🤖 CI

- One unit-tests job per run-all lane; restore vitest module cache ([c8be53991](https://github.com/debuglebowski/slayzone/commit/c8be53991))

### ❤️ Contributors

- Debuglebowski
- Wise-toddler ([@wise-toddler](https://github.com/wise-toddler))
- Kalle

## v0.36.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.35.0...v0.36.0)

### 🚀 Enhancements

- **server:** Slice 6 — standalone sidecar fully functional (dark) ([71eaa885b](https://github.com/debuglebowski/slayzone/commit/71eaa885b))
- **server-mode:** Slice 7 — local/remote toggle + supervisor wiring ([2b9fc7ef2](https://github.com/debuglebowski/slayzone/commit/2b9fc7ef2))
- **server-mode:** Slice 9 — local cutover to standalone sidecar ([82edeceb3](https://github.com/debuglebowski/slayzone/commit/82edeceb3))
- **chromium:** Home tab — ticket board over sidecar tRPC-WS ([ed8279fb1](https://github.com/debuglebowski/slayzone/commit/ed8279fb1))
- **chromium:** Export shell-CSP loopback-ws patch (0079) ([b2883881a](https://github.com/debuglebowski/slayzone/commit/b2883881a))
- **home:** Move HomeDetail + panel lazy-loaders into @slayzone/home ([76c0fc0f2](https://github.com/debuglebowski/slayzone/commit/76c0fc0f2))
- **home:** Add self-wiring HomeContainer (shared Home shell) ([992e13ff9](https://github.com/debuglebowski/slayzone/commit/992e13ff9))
- **chromium:** Full Home experience in fork via HomeContainer ([12668e777](https://github.com/debuglebowski/slayzone/commit/12668e777))
- **server:** Native reveal/open for the standalone sidecar (no Electron) ([49a1ff3e7](https://github.com/debuglebowski/slayzone/commit/49a1ff3e7))
- **chromium:** Render the real @slayzone/sidebar in the fork ([f35df61b5](https://github.com/debuglebowski/slayzone/commit/f35df61b5))
- **chromium:** Placeholder tab-bar chrome above the fork home ([5c7d32b02](https://github.com/debuglebowski/slayzone/commit/5c7d32b02))
- **chromium:** Port Task Detail page into the fork ([307fd1405](https://github.com/debuglebowski/slayzone/commit/307fd1405))
- **agent-prompts:** User-prompt messages sidebar ([c9d175cb9](https://github.com/debuglebowski/slayzone/commit/c9d175cb9))
- **agent-sessions:** First-class model + read cutover ([cb6e64732](https://github.com/debuglebowski/slayzone/commit/cb6e64732))
- **chromium:** Mount agent panels + dialog/overlay scaffold ([b1e0333d2](https://github.com/debuglebowski/slayzone/commit/b1e0333d2))
- **terminal:** Move agent-prompts toggle into the sidebar ([4b64f59f4](https://github.com/debuglebowski/slayzone/commit/4b64f59f4))
- **fork:** Wire command palette + first-run dialogs into chromium shell ([89b35c431](https://github.com/debuglebowski/slayzone/commit/89b35c431))
- **fork:** Wire Convex/GitHub auth (mac+linux) ([9eadd7e60](https://github.com/debuglebowski/slayzone/commit/9eadd7e60))
- **fork:** Wire feedback dialog into chromium fork sidebar ([0ef02e501](https://github.com/debuglebowski/slayzone/commit/0ef02e501))
- **fork:** Windows slayzone:// OAuth deep-link via sidecar HTTP route ([3dedc29b2](https://github.com/debuglebowski/slayzone/commit/3dedc29b2))
- **terminal:** Warm agent pool + first-class agent sessions ([62ba625ea](https://github.com/debuglebowski/slayzone/commit/62ba625ea))
- **diagnostics:** Persist sidecar diagnostics + instrument warm pool ([f2aa53a4d](https://github.com/debuglebowski/slayzone/commit/f2aa53a4d))
- **server:** Sidecar build identity, stale detection, dev hot-restart ([52ba3f6b0](https://github.com/debuglebowski/slayzone/commit/52ba3f6b0))
- **terminal:** Add tab label for qwen-code provider ([6fceac3f9](https://github.com/debuglebowski/slayzone/commit/6fceac3f9))
- **diagnostics:** Trace terminal mount + temp-task create timing ([9a5839092](https://github.com/debuglebowski/slayzone/commit/9a5839092))
- **release:** Tag-push beta releases, GitHub-only ([7610a4da8](https://github.com/debuglebowski/slayzone/commit/7610a4da8))
- **cli:** Hub URL + token plumbing (dark, legacy default) ([44c8cc15f](https://github.com/debuglebowski/slayzone/commit/44c8cc15f))
- **runners:** Fleet schema (v149) + @slayzone/runners domain (dark) ([fa45e0923](https://github.com/debuglebowski/slayzone/commit/fa45e0923))
- **transport:** Dark hub REST read/CRUD surface for CLI ([d3e4dc6e9](https://github.com/debuglebowski/slayzone/commit/d3e4dc6e9))
- **hub-auth:** Dark BetterAuth scaffold (isolated sqlite) ([1fbff6751](https://github.com/debuglebowski/slayzone/commit/1fbff6751))
- **hub-identity:** Dark self-signed TLS identity lib ([c15792f80](https://github.com/debuglebowski/slayzone/commit/c15792f80))
- **fleet:** Dark duplex protocol, hub gateway, runner skeleton ([c11fb26e8](https://github.com/debuglebowski/slayzone/commit/c11fb26e8))
- **fleet-auth:** Enrollment/apiKey adapters for hub gateway (dark) ([410882013](https://github.com/debuglebowski/slayzone/commit/410882013))
- **runner:** Pty/git/fs/proc exec handlers (dark) ([37aae82ac](https://github.com/debuglebowski/slayzone/commit/37aae82ac))
- **fleet:** Hub-side routing exec-proxies + git/fs/proc frames (dark) ([2f02587ad](https://github.com/debuglebowski/slayzone/commit/2f02587ad))
- **terminal:** PtyBackend spawn seam + runnerId spawn-lookup (dark) ([3779264a8](https://github.com/debuglebowski/slayzone/commit/3779264a8))
- **processes:** ProcessBackend spawn seam (dark) ([bc990ec11](https://github.com/debuglebowski/slayzone/commit/bc990ec11))
- **fleet:** Wire runner exec routing under fleet_mode gate (dark) ([a599b6809](https://github.com/debuglebowski/slayzone/commit/a599b6809))
- **fleet:** Mount gateway/auth on hub + runners router + local-runner supervisor (dark) ([e4bf624c4](https://github.com/debuglebowski/slayzone/commit/e4bf624c4))
- **fleet:** Bridge fleet_mode gate to sidecar + setBootSettings (dark) ([b60ff8572](https://github.com/debuglebowski/slayzone/commit/b60ff8572))
- **settings:** Fleet settings tab — toggle, runner enrollment, runner list (dark) ([5bca19e5e](https://github.com/debuglebowski/slayzone/commit/5bca19e5e))
- **task:** Per-task runner selector + project default-runner selector (dark) ([080dd54a9](https://github.com/debuglebowski/slayzone/commit/080dd54a9))
- **terminal:** Remote-runner per-PTY env + per-task token mint (dark) ([0cf0c72ca](https://github.com/debuglebowski/slayzone/commit/0cf0c72ca))
- **cli:** Route read/CRUD commands through hub REST + close parity gaps ([1083f188e](https://github.com/debuglebowski/slayzone/commit/1083f188e))
- **fleet:** Wire remote-mcp-env provider + agent-hook token enforcement ([a0620fd34](https://github.com/debuglebowski/slayzone/commit/a0620fd34))
- **cli:** Route artifact metadata commands through hub REST ([fb577df53](https://github.com/debuglebowski/slayzone/commit/fb577df53))
- **fleet:** TLS + cert-pinning on /fleet via separate https listener ([bd6dca94a](https://github.com/debuglebowski/slayzone/commit/bd6dca94a))
- **fleet:** Local runner boot auto-mint + auto-enroll (zero-config local fleet) ([05fc9d2e5](https://github.com/debuglebowski/slayzone/commit/05fc9d2e5))
- **fleet:** Single ~/.slayzone/config.json for hub + runner (+ per-install secret) ([dfa19089d](https://github.com/debuglebowski/slayzone/commit/dfa19089d))
- **federation:** Multi-hub — client connects to N full-data hubs at once ([67c7e09a8](https://github.com/debuglebowski/slayzone/commit/67c7e09a8))
- **task-terminals:** Add session-history sidebar ([89a032cef](https://github.com/debuglebowski/slayzone/commit/89a032cef))
- **hub:** SLAYZONE_MODE remote hardening ([b8ee56dea](https://github.com/debuglebowski/slayzone/commit/b8ee56dea))
- **hub,runner:** Interactive first-run setup ([990099a3b](https://github.com/debuglebowski/slayzone/commit/990099a3b))
- **task:** Add status-regression telemetry ([2741e3f45](https://github.com/debuglebowski/slayzone/commit/2741e3f45))
- **hub:** Verify bearer on /api/* + /mcp, not just /trpc ([5294bee0f](https://github.com/debuglebowski/slayzone/commit/5294bee0f))
- **hub:** Report identity on /health, gate host details to loopback ([5a8fd8482](https://github.com/debuglebowski/slayzone/commit/5a8fd8482))
- **platform:** Hub names, port block, discovery and OS service units ([66cde3ba0](https://github.com/debuglebowski/slayzone/commit/66cde3ba0))
- **cli:** Run and address hubs — create/start/stop/rm, ls, --hub ([b242279ca](https://github.com/debuglebowski/slayzone/commit/b242279ca))
- **cli:** Slay computer — install computers as OS services ([f9b4c1ae1](https://github.com/debuglebowski/slayzone/commit/f9b4c1ae1))
- **hub:** Close public signup, add slay hub users add/ls/rm ([532a240a7](https://github.com/debuglebowski/slayzone/commit/532a240a7))
- **runners:** Choose which hub a runner connects to ([0398e88cb](https://github.com/debuglebowski/slayzone/commit/0398e88cb))
- **cli:** Resolve task id prefixes on the hub, not from its DB file ([ec0c6cf2c](https://github.com/debuglebowski/slayzone/commit/ec0c6cf2c))
- **cli:** Move done-status and init skill logic to the hub ([5b0567e26](https://github.com/debuglebowski/slayzone/commit/5b0567e26))
- **cli:** Route artifact content and version history through the hub ([8cc9cc475](https://github.com/debuglebowski/slayzone/commit/8cc9cc475))
- **chat:** Run chat agents on runners ([cc2cd9974](https://github.com/debuglebowski/slayzone/commit/cc2cd9974))
- **worktrees:** Route worktree work per task ([f999fd37e](https://github.com/debuglebowski/slayzone/commit/f999fd37e))
- **runners:** Runners run the agents — no in-process fallback ([af87a9d2e](https://github.com/debuglebowski/slayzone/commit/af87a9d2e))
- **runners:** Single authority for runner usability ([0c69df47d](https://github.com/debuglebowski/slayzone/commit/0c69df47d))
- **runner:** Recover from a spent join token instead of dying ([887bc62de](https://github.com/debuglebowski/slayzone/commit/887bc62de))
- **runner:** Surface needs-re-enrollment instead of auto-healing it ([01f9efef8](https://github.com/debuglebowski/slayzone/commit/01f9efef8))
- **runners:** Enforce runners-only exec — no in-process fallback ([86a517239](https://github.com/debuglebowski/slayzone/commit/86a517239))
- **runner:** Warm-pool primitive on the runner (Phase 6, slice 1) ([73d86ad20](https://github.com/debuglebowski/slayzone/commit/73d86ad20))
- **hub:** Routed warm adoption on the pty backend (Phase 6, slice 2) ([f67d13ca0](https://github.com/debuglebowski/slayzone/commit/f67d13ca0))
- Warm pool runs on runners; hub can no longer spawn an agent (Phase 6) ([e9295d915](https://github.com/debuglebowski/slayzone/commit/e9295d915))
- **artifacts:** Per-artifact zoom control in viewer header ([a26affc85](https://github.com/debuglebowski/slayzone/commit/a26affc85))
- **diagnostics:** Record the runner loss behind mass session death ([edc7b9b51](https://github.com/debuglebowski/slayzone/commit/edc7b9b51))
- **cli:** Finish the CLI cutover — tasks create reaches a remote hub ([83fa8079f](https://github.com/debuglebowski/slayzone/commit/83fa8079f))
- **runner:** Report runner exits, add a manual restart ([373011457](https://github.com/debuglebowski/slayzone/commit/373011457))
- **runner:** Restart the local runner from Settings ([721ed44de](https://github.com/debuglebowski/slayzone/commit/721ed44de))
- **ui:** Loading dots dissolve instead of ending in a square ([ba36cc0fa](https://github.com/debuglebowski/slayzone/commit/ba36cc0fa))
- **sidebar:** Star projects to keep them out of the inactive collapse ([cc792ea7c](https://github.com/debuglebowski/slayzone/commit/cc792ea7c))
- **cli:** Add slay update command for global npm/pnpm/bun installs ([6c4413f63](https://github.com/debuglebowski/slayzone/commit/6c4413f63))
- **federation:** Add a remote hub live, no restart ([1d6bfd33b](https://github.com/debuglebowski/slayzone/commit/1d6bfd33b))
- **cli:** Reach the hub over REST, never SQLite ([0cfb1afcd](https://github.com/debuglebowski/slayzone/commit/0cfb1afcd))
- **runner:** Standalone runners install their own agent hooks ([b14fd2828](https://github.com/debuglebowski/slayzone/commit/b14fd2828))
- **hubs:** Edit + verify row actions, sign-in only when hub gates ([75f6d6adf](https://github.com/debuglebowski/slayzone/commit/75f6d6adf))
- **sessions:** Switch and delete sessions from the history sidebar ([73e317718](https://github.com/debuglebowski/slayzone/commit/73e317718))
- **federation:** Create tasks on any hub's project ([3724953ed](https://github.com/debuglebowski/slayzone/commit/3724953ed))
- **settings:** Nest runners inside their hub card ([2b7c26a20](https://github.com/debuglebowski/slayzone/commit/2b7c26a20))
- **settings:** Fixed slots for hub cards, local hub as a singleton ([175773e1e](https://github.com/debuglebowski/slayzone/commit/175773e1e))
- **transport:** GET /api/runners so the CLI can read the roster ([00c2751a5](https://github.com/debuglebowski/slayzone/commit/00c2751a5))
- **runner:** Route workspace filesystem to the owning runner ([62cb3e972](https://github.com/debuglebowski/slayzone/commit/62cb3e972))
- **runner:** Project paths belong to the runner, not the hub ([c3ab062e8](https://github.com/debuglebowski/slayzone/commit/c3ab062e8))
- **runner:** Chat carries projectId; UI for git mode, lock, readiness ([cffc0f098](https://github.com/debuglebowski/slayzone/commit/cffc0f098))
- **computer:** Host id + machines, so computers on one box group ([3d13041a6](https://github.com/debuglebowski/slayzone/commit/3d13041a6))
- **computer:** Surface the machine a computer sits on, and let it be named ([8c26ce7d8](https://github.com/debuglebowski/slayzone/commit/8c26ce7d8))
- **hub:** Require client auth on every non-supervised hub ([17bd8b638](https://github.com/debuglebowski/slayzone/commit/17bd8b638))
- **computer:** Ownership and visibility, enforced in the store ([14438957e](https://github.com/debuglebowski/slayzone/commit/14438957e))
- **computer:** Three lifecycle states — offline, revoked, deleted ([fb6ec6404](https://github.com/debuglebowski/slayzone/commit/fb6ec6404))
- **computer:** Push connection status, and warn on offline in the pickers ([aeebe5565](https://github.com/debuglebowski/slayzone/commit/aeebe5565))
- **computer:** Multi-hub configuration (config half of D4) ([f4df4f3e9](https://github.com/debuglebowski/slayzone/commit/f4df4f3e9))
- **computer:** One dialer per hub (runtime half of D4) ([3f3f594e3](https://github.com/debuglebowski/slayzone/commit/3f3f594e3))
- **web-access:** Web shell + hub auth hardening (phases 0-2) ([85d5a6aae](https://github.com/debuglebowski/slayzone/commit/85d5a6aae))
- **task-artifacts:** Add theme toggle for HTML artifact preview ([f0cbe1fee](https://github.com/debuglebowski/slayzone/commit/f0cbe1fee))
- **db:** Refuse to start on a schema newer than the build ([6ad806672](https://github.com/debuglebowski/slayzone/commit/6ad806672))
- **hub:** ⚠️  Per-hub switches replace SLAYZONE_MODE; the hub stops doing TLS ([db054d9fd](https://github.com/debuglebowski/slayzone/commit/db054d9fd))
- **platform:** Security audit events on stdout (T-03) ([001a98356](https://github.com/debuglebowski/slayzone/commit/001a98356))
- **hub-auth:** Account model — role + disable instead of delete (T-08) ([7a3631a46](https://github.com/debuglebowski/slayzone/commit/7a3631a46))
- **hub:** Refuse processes and integrations when switched off (T-04, T-05, T-07) ([9b3a88d28](https://github.com/debuglebowski/slayzone/commit/9b3a88d28))
- **hub:** No hub-local exec or file access with processes off; CI guard (T-06) ([#111](https://github.com/debuglebowski/slayzone/pull/111))
- **hub:** Project ownership + per-user settings (T-16) ([#112](https://github.com/debuglebowski/slayzone/pull/112))
- **hub:** Admin vs user authorization on every tRPC, REST and MCP item (T-15) ([#113](https://github.com/debuglebowski/slayzone/pull/113))
- **hub:** Entra ID sign-in — single tenant, certificate assertion, MFA + app roles (T-09) ([#114](https://github.com/debuglebowski/slayzone/pull/114))
- **hub:** Real client IP behind a trusted front end (T-22) ([#116](https://github.com/debuglebowski/slayzone/pull/116))
- **hub:** Session content retention sweep (T-23) ([#117](https://github.com/debuglebowski/slayzone/pull/117))
- **hub:** Password sign-in off closes every password path; break-glass (T-10) ([#119](https://github.com/debuglebowski/slayzone/pull/119))
- **hub:** Security headers on every hub response (T-25) ([#118](https://github.com/debuglebowski/slayzone/pull/118))
- **hub:** A reachable hub writes and logs no generated secret (T-11) ([#125](https://github.com/debuglebowski/slayzone/pull/125))
- **hub:** Leavers and session lifetimes — disable revokes everything, hourly Entra re-check (T-12) ([#126](https://github.com/debuglebowski/slayzone/pull/126))
- CLI + desktop sign-in through the browser on Entra hubs — device code (T-14) ([#123](https://github.com/debuglebowski/slayzone/pull/123))
- **hub:** Owner checks on every tRPC procedure and live stream (T-17) ([#124](https://github.com/debuglebowski/slayzone/pull/124))
- **hub:** Owner checks on REST, MCP and agent-hook ingestion (T-18) ([#127](https://github.com/debuglebowski/slayzone/pull/127))
- **hub:** Own-content export, owner-bound MCP sessions, admin routes and project settings owner-checked (T-101/T-105/T-106/T-108) ([#130](https://github.com/debuglebowski/slayzone/pull/130))
- **hub:** Computer ownership and visibility end to end (T-19) ([#131](https://github.com/debuglebowski/slayzone/pull/131))
- **tabs:** ⌘⇧T reopens closed temporary terminals ([c81deddf4](https://github.com/debuglebowski/slayzone/commit/c81deddf4))
- **shortcuts:** ⌘Z/⌘⇧Z undo/redo from a focused terminal ([894eea7ce](https://github.com/debuglebowski/slayzone/commit/894eea7ce))
- **hub:** Break-glass v2 — one-time admin grant over a local socket, no restart, no password ([#133](https://github.com/debuglebowski/slayzone/pull/133))
- **hub:** Rate limits and flood caps (T-26) ([#139](https://github.com/debuglebowski/slayzone/pull/139))
- **hub:** Join tokens minted by an admin for a named user, 1-hour cap, audited (T-20) ([#138](https://github.com/debuglebowski/slayzone/pull/138))
- **hub,web-shell:** Web shell sign-in/out through Entra SSO, cookie-only session (T-13) ([#140](https://github.com/debuglebowski/slayzone/pull/140))
- **terminal:** Agent startup mode setting (manual/auto/instant) ([4f12a546c](https://github.com/debuglebowski/slayzone/commit/4f12a546c))
- **hub:** Record main-thread freezes with their cause ([0e7cae12d](https://github.com/debuglebowski/slayzone/commit/0e7cae12d))
- **terminal:** Starting spinner on tabs; dead tab says why it ended ([5dcd255e9](https://github.com/debuglebowski/slayzone/commit/5dcd255e9))
- **sidebar:** Tooltips on project row icons ([7bc4437cd](https://github.com/debuglebowski/slayzone/commit/7bc4437cd))
- **sidebar:** Show tags toggle in tree view ([4955224f8](https://github.com/debuglebowski/slayzone/commit/4955224f8))
- **search:** Task commands in Cmd+K palette ([1b24c9d42](https://github.com/debuglebowski/slayzone/commit/1b24c9d42))
- **search:** Full task command coverage + match-tier ranking ([36626bb62](https://github.com/debuglebowski/slayzone/commit/36626bb62))
- **search:** Nest sub-page items under their command ([4a3c3cb87](https://github.com/debuglebowski/slayzone/commit/4a3c3cb87))

### 🔥 Performance

- **main:** Proactive renderer GC to reclaim Blink/Oilpan garbage under load ([dd62c14d3](https://github.com/debuglebowski/slayzone/commit/dd62c14d3))
- **main:** Harden proactive-gc — 2-pass collect, data-validated threshold ([7d6212bb0](https://github.com/debuglebowski/slayzone/commit/7d6212bb0))
- **terminal:** Skip unused buildMcpEnv on pre-warmed adoption ([d9ad96f35](https://github.com/debuglebowski/slayzone/commit/d9ad96f35))
- **ui:** One modal check per keystroke, hidden tabs skip key listeners ([754b509b3](https://github.com/debuglebowski/slayzone/commit/754b509b3))
- **app:** Tab switch cost independent of open tabs ([31370997a](https://github.com/debuglebowski/slayzone/commit/31370997a))
- React Compiler covers the task tab tree ([f58071288](https://github.com/debuglebowski/slayzone/commit/f58071288))
- **terminal:** Hidden terminals parse output but don't paint ([4beaea0f8](https://github.com/debuglebowski/slayzone/commit/4beaea0f8))
- **ui:** Closed menus cost nothing per keystroke ([e84e48caf](https://github.com/debuglebowski/slayzone/commit/e84e48caf))
- React Compiler covers terminal, browser, artifacts, editor, chat ([8c872ce3e](https://github.com/debuglebowski/slayzone/commit/8c872ce3e))
- **app:** Tab switch no longer re-renders App ([75e2ce42a](https://github.com/debuglebowski/slayzone/commit/75e2ce42a))
- **task:** Tab reveal no longer remounts select options ([681374113](https://github.com/debuglebowski/slayzone/commit/681374113))
- **board:** Card dialogs mount on first open ([bf5105efc](https://github.com/debuglebowski/slayzone/commit/bf5105efc))
- **dev:** Cached parallel React Compiler, no mid-boot reload ([1585ba6ab](https://github.com/debuglebowski/slayzone/commit/1585ba6ab))
- Task changes patch rows; fix browser tabs stuck loading ([bd74fbed9](https://github.com/debuglebowski/slayzone/commit/bd74fbed9))
- **terminal:** Staggered boot, agent start queue, idle tab hydration ([b129a62c7](https://github.com/debuglebowski/slayzone/commit/b129a62c7))
- **terminal:** Faster Cmd+Shift+N agent startup ([e1bde6d58](https://github.com/debuglebowski/slayzone/commit/e1bde6d58))
- **transport:** Skip superjson walk for plain-JSON responses ([5f8f730ee](https://github.com/debuglebowski/slayzone/commit/5f8f730ee))
- **terminal:** Cmd+Shift+N typeable at once ([96a1510be](https://github.com/debuglebowski/slayzone/commit/96a1510be))
- **tasks:** New task no longer re-renders every open tab ([7c647f71c](https://github.com/debuglebowski/slayzone/commit/7c647f71c))
- **app:** Idle-preload all lazy modals, one chunk per idle slot ([fa85ca15f](https://github.com/debuglebowski/slayzone/commit/fa85ca15f))

### 🩹 Fixes

- **server-mode:** Complete slice-9 side-car seams (e2e regressions) ([4d38e91e6](https://github.com/debuglebowski/slayzone/commit/4d38e91e6))
- **e2e:** Seed pending-spawn so agent-hook session-id persists (41/45) ([c31d82dd7](https://github.com/debuglebowski/slayzone/commit/c31d82dd7))
- **e2e:** Drive session-detection via side-car for 28 detect tests ([950611748](https://github.com/debuglebowski/slayzone/commit/950611748))
- **chromium:** Distinguish connecting / unreachable / empty in Home tab ([cab079e49](https://github.com/debuglebowski/slayzone/commit/cab079e49))
- **ui:** Hoist Tooltip to a single root TooltipProvider (drop per-instance providers) ([d4aed2f3a](https://github.com/debuglebowski/slayzone/commit/d4aed2f3a))
- **test-utils:** Repair shared test harness + de-stale run-all paths ([f2e64fcef](https://github.com/debuglebowski/slayzone/commit/f2e64fcef))
- **terminal:** Dedupe conversation-id persist write ([519eac9d9](https://github.com/debuglebowski/slayzone/commit/519eac9d9))
- **task:** Re-enable startup purge + artifact watcher in the sidecar boot ([926e22e09](https://github.com/debuglebowski/slayzone/commit/926e22e09))
- **cli:** Exclude soft-deleted tasks from list/search/subtasks/projects ([1ce49546d](https://github.com/debuglebowski/slayzone/commit/1ce49546d))
- **ai-config:** Initialize aiConfigOps in the sidecar composition ([f52dd913f](https://github.com/debuglebowski/slayzone/commit/f52dd913f))
- **task:** Make updateTask atomic with its activity-event write ([d3506458d](https://github.com/debuglebowski/slayzone/commit/d3506458d))
- **rest:** Repair REST/MCP task-suite setup + un-awaited unarchive route ([a8897d315](https://github.com/debuglebowski/slayzone/commit/a8897d315))
- **terminal:** Initialize warm-process pool in the sidecar ([3d76e80de](https://github.com/debuglebowski/slayzone/commit/3d76e80de))
- **settings:** Render newly-added web panel immediately ([491bd59ff](https://github.com/debuglebowski/slayzone/commit/491bd59ff))
- **processes:** Scope listForTask to project when taskId is null ([67492e114](https://github.com/debuglebowski/slayzone/commit/67492e114))
- **chromium:** Pin dev:chromium to private ports, verify sidecar identity ([0e75e83a4](https://github.com/debuglebowski/slayzone/commit/0e75e83a4))
- **server:** Parse windowId in the sidecar WS createContext ([9eb054da3](https://github.com/debuglebowski/slayzone/commit/9eb054da3))
- **server:** Restrict sidecar unix socket to owner-only permissions ([4be0e3965](https://github.com/debuglebowski/slayzone/commit/4be0e3965))
- **auth:** Sanitize OAuth callback errors, guard unsolicited deep-links ([2a008d990](https://github.com/debuglebowski/slayzone/commit/2a008d990))
- **theme:** Resolve "system" preference via matchMedia for the fork sidecar ([43e30c0ac](https://github.com/debuglebowski/slayzone/commit/43e30c0ac))
- **renderer-app:** Hide tab bar in tree-sidebar mode ([bad1dd02b](https://github.com/debuglebowski/slayzone/commit/bad1dd02b))
- **mcp:** Resolve current task id via session for warm-pool agents ([25c9d6585](https://github.com/debuglebowski/slayzone/commit/25c9d6585))
- **terminal:** Resize warm-adopted pty to the tab's real dimensions ([4a564650a](https://github.com/debuglebowski/slayzone/commit/4a564650a))
- **mcp:** Pass session id as an explicit tool arg, not process.env ([277559c1d](https://github.com/debuglebowski/slayzone/commit/277559c1d))
- **terminal:** Set SLAYZONE_PROJECT_ID on warm-pool spawns ([dec81a980](https://github.com/debuglebowski/slayzone/commit/dec81a980))
- **server:** Non-clobber guard for mcp_server_port ([975d77580](https://github.com/debuglebowski/slayzone/commit/975d77580))
- **terminal:** Detect kitty CSI-u Enter as submit ([562b399ff](https://github.com/debuglebowski/slayzone/commit/562b399ff))
- **transport:** Resolve warm-pool session taskId from DB binding ([5b8d08838](https://github.com/debuglebowski/slayzone/commit/5b8d08838))
- **terminal:** Skip stale reconcile stomp via push-freshness guard ([5ef6c13f5](https://github.com/debuglebowski/slayzone/commit/5ef6c13f5))
- **server:** Wire attention + auto-move to sidecar pty runtime ([9f25ec00f](https://github.com/debuglebowski/slayzone/commit/9f25ec00f))
- **fleet:** Stable /fleet port + deterministic local-runner id (no orphan runners) ([3d834a214](https://github.com/debuglebowski/slayzone/commit/3d834a214))
- **terminal:** Break zero-turn resume-death loop; disk = resume truth ([eac0413de](https://github.com/debuglebowski/slayzone/commit/eac0413de))
- **ci:** Scrub inherited SlayZone env in publish smoke boot ([fd8b6701d](https://github.com/debuglebowski/slayzone/commit/fd8b6701d))
- **release:** Cut-beta survives failed tag fetch ([d8bf32d4f](https://github.com/debuglebowski/slayzone/commit/d8bf32d4f))
- **app:** Declare ws + @trpc/server deps used by host-capability-server ([f12e78636](https://github.com/debuglebowski/slayzone/commit/f12e78636))
- **release:** Hub/runner publish uses shared version, beta tag, node 24 ([05d14556c](https://github.com/debuglebowski/slayzone/commit/05d14556c))
- **artifacts:** Read fresh content on disk reload, not stale query cache ([2a0b09186](https://github.com/debuglebowski/slayzone/commit/2a0b09186))
- **hub:** Don't let best-effort boot steps crash the hub on a bad DB ([40d5e45d7](https://github.com/debuglebowski/slayzone/commit/40d5e45d7))
- **publish:** Pin npm 11.5.1 not @latest — @latest(12.x) breaks node-pty build ([36947255a](https://github.com/debuglebowski/slayzone/commit/36947255a))
- **publish:** Idempotent per-pkg publish — skip versions already on registry ([192cb488b](https://github.com/debuglebowski/slayzone/commit/192cb488b))
- **terminal:** Drop SLAYZONE_MCP_HOST rewrite for docker/ssh ([649e75783](https://github.com/debuglebowski/slayzone/commit/649e75783))
- **artifacts:** Read blob when no working file + migrate blobs/ dir ([ce86749b8](https://github.com/debuglebowski/slayzone/commit/ce86749b8))
- **app:** Mark the host-spawned local runner SUPERVISED ([397998a74](https://github.com/debuglebowski/slayzone/commit/397998a74))
- **storage:** Make userData migration copy-only + channel-scoped ([e28d3600c](https://github.com/debuglebowski/slayzone/commit/e28d3600c))
- **terminal:** Stop terminal rendering wider than its panel ([32ed14af6](https://github.com/debuglebowski/slayzone/commit/32ed14af6))
- **terminal:** Strip cursor-position queries from replayable pty buffer ([e323134b5](https://github.com/debuglebowski/slayzone/commit/e323134b5))
- **ci:** Exclude .test.tsx from transport typecheck ([0501b498a](https://github.com/debuglebowski/slayzone/commit/0501b498a))
- **ci:** Declare vitest devDep in hub ([408fa8f7c](https://github.com/debuglebowski/slayzone/commit/408fa8f7c))
- **hub:** Add node shebang to published bin ([e84cd5e2e](https://github.com/debuglebowski/slayzone/commit/e84cd5e2e))
- **terminal:** Repair every pane after a shared glyph-atlas repack ([903164235](https://github.com/debuglebowski/slayzone/commit/903164235))
- **runners:** Deliver the first remote pty chunk; keep buffered frames verbatim ([ffb1b460d](https://github.com/debuglebowski/slayzone/commit/ffb1b460d))
- **terminal:** Seven byte-filter defects + unusable scramble diagnostics ([10db5d348](https://github.com/debuglebowski/slayzone/commit/10db5d348))
- **diagnostics:** Bound the payload blobs offloaded to disk ([586515882](https://github.com/debuglebowski/slayzone/commit/586515882))
- **task:** Honor in-band /clear as the current session ([6bff51e48](https://github.com/debuglebowski/slayzone/commit/6bff51e48))
- **release:** Publish script aborted on macOS for a dep-less package ([b09e0832b](https://github.com/debuglebowski/slayzone/commit/b09e0832b))
- **cli:** Hub create on a VPS — bus detection, version pin, clean failure ([e8047da47](https://github.com/debuglebowski/slayzone/commit/e8047da47))
- **cli:** Hub rm could not remove a hub that was not running ([47d8412da](https://github.com/debuglebowski/slayzone/commit/47d8412da))
- **runner:** Repair proc.* wire, make it duplex + sequenced ([d2d7d4e94](https://github.com/debuglebowski/slayzone/commit/d2d7d4e94))
- **task:** Keep hub-storage fs ops off the runner ([ddf4de351](https://github.com/debuglebowski/slayzone/commit/ddf4de351))
- **task:** No runner skips auto-worktree instead of failing task create ([ee62547bc](https://github.com/debuglebowski/slayzone/commit/ee62547bc))
- **runner:** Git handler now speaks the shared frame contract ([22a49738f](https://github.com/debuglebowski/slayzone/commit/22a49738f))
- **e2e:** Unshadow bootConfigPath in the hub-toggle spec ([bb999e9b3](https://github.com/debuglebowski/slayzone/commit/bb999e9b3))
- **e2e:** Resolve hook identity + boot-config path from one place ([5490f0dc0](https://github.com/debuglebowski/slayzone/commit/5490f0dc0))
- **terminal:** Restore the crash recovery shell on the runner path ([b2bd58ec3](https://github.com/debuglebowski/slayzone/commit/b2bd58ec3))
- **test:** Stop test:unit aborting halfway through the suite ([3eb02a53f](https://github.com/debuglebowski/slayzone/commit/3eb02a53f))
- **e2e:** Re-gate on a usable runner after resetApp; unwire proc routing ([4fd7ba7a8](https://github.com/debuglebowski/slayzone/commit/4fd7ba7a8))
- **e2e:** Keep the post-reset runner wait inside the beforeAll budget ([89d8c23c1](https://github.com/debuglebowski/slayzone/commit/89d8c23c1))
- **runner:** Reconnect fast on the first attempt (1s → 100ms) ([939301b84](https://github.com/debuglebowski/slayzone/commit/939301b84))
- **e2e:** Make the post-reset runner wait cheap, not a poll ([d2c0e2bee](https://github.com/debuglebowski/slayzone/commit/d2c0e2bee))
- **hub-auth:** Stop rate-limiting runner api-key verification ([810b65954](https://github.com/debuglebowski/slayzone/commit/810b65954))
- **hub:** Wire idle-close config in the side-car — hibernation was dead ([9023df2fe](https://github.com/debuglebowski/slayzone/commit/9023df2fe))
- **pty:** Keep mouse reports out of the stdin buffer ([702fe243a](https://github.com/debuglebowski/slayzone/commit/702fe243a))
- **e2e:** Reaper killed the dev app's live runner ([3468b577d](https://github.com/debuglebowski/slayzone/commit/3468b577d))
- **cli:** Hub create stranded a hub that never came up ([85d775712](https://github.com/debuglebowski/slayzone/commit/85d775712))
- **e2e:** Stop window raise stealing focus mid-suite ([8410186da](https://github.com/debuglebowski/slayzone/commit/8410186da))
- **settings:** Hubs table clumped left, trailed off right ([a779bb8d7](https://github.com/debuglebowski/slayzone/commit/a779bb8d7))
- **artifacts:** Downloads dead in sidecar — bridge via AppDeps ([b7dc8e450](https://github.com/debuglebowski/slayzone/commit/b7dc8e450))
- **runner:** Lid close killed every agent — detach, don't reap ([aaad94cbd](https://github.com/debuglebowski/slayzone/commit/aaad94cbd))
- **sidebar:** Tree project expansion reset on remount ([10d958005](https://github.com/debuglebowski/slayzone/commit/10d958005))
- **ci:** Keep tsx harness scripts out of platform's vitest glob ([732da512c](https://github.com/debuglebowski/slayzone/commit/732da512c))
- **ci:** Drop expression syntax from a shell comment ([c91751880](https://github.com/debuglebowski/slayzone/commit/c91751880))
- **release:** Only pass --target when the tag needs creating ([ef043424f](https://github.com/debuglebowski/slayzone/commit/ef043424f))
- **terminal:** Auto-restore agents whose task tab was closed on restart ([1a463d709](https://github.com/debuglebowski/slayzone/commit/1a463d709))
- **terminal:** Restart/reset no longer drops session to Start gate ([aac450cc7](https://github.com/debuglebowski/slayzone/commit/aac450cc7))
- **processes:** Reap orphaned dev-server pids after uncontrolled exit ([c0e13a115](https://github.com/debuglebowski/slayzone/commit/c0e13a115))
- **terminal:** Restart dropped every agent to the Start gate ([09f75abd5](https://github.com/debuglebowski/slayzone/commit/09f75abd5))
- **hooks:** Anchor machine-wide hook paths on $HOME, not the process root ([c5e035e70](https://github.com/debuglebowski/slayzone/commit/c5e035e70))
- **hooks:** Stop claiming another tool's hooks/notify.sh ([5da924b3e](https://github.com/debuglebowski/slayzone/commit/5da924b3e))
- **terminal:** Answer XTVERSION server-side so replays can't wedge agents ([6deb7575a](https://github.com/debuglebowski/slayzone/commit/6deb7575a))
- **diagnostics:** Push saved config to the desktop, which records from its own copy ([b843d67b0](https://github.com/debuglebowski/slayzone/commit/b843d67b0))
- **cli:** Type the test harness db structurally, not via better-sqlite3 ([55041e57b](https://github.com/debuglebowski/slayzone/commit/55041e57b))
- **terminal:** Await runner spawn confirmation, don't race a pid timer ([eb83101a9](https://github.com/debuglebowski/slayzone/commit/eb83101a9))
- **e2e:** Isolate suite from co-resident app + fix 4 defects ([5b079e5f8](https://github.com/debuglebowski/slayzone/commit/5b079e5f8))
- **transport:** Fail hub ops that never get a socket ([6cd4e8eb5](https://github.com/debuglebowski/slayzone/commit/6cd4e8eb5))
- **sidebar:** Drop on first group header never changed status ([16ebcded9](https://github.com/debuglebowski/slayzone/commit/16ebcded9))
- **task:** Make board ordering total so equal rows cannot swap ([b89ff17a6](https://github.com/debuglebowski/slayzone/commit/b89ff17a6))
- **platform:** Detect a user bus that only lacks XDG_RUNTIME_DIR ([53ea128ec](https://github.com/debuglebowski/slayzone/commit/53ea128ec))
- **cli:** One truth for whether a runner exists ([15dfd9977](https://github.com/debuglebowski/slayzone/commit/15dfd9977))
- **cli:** Read journald when waiting for a systemd runner to enroll ([a30db1a2f](https://github.com/debuglebowski/slayzone/commit/a30db1a2f))
- **cli:** Never start a second hub on a root that already has one ([a3ef52e86](https://github.com/debuglebowski/slayzone/commit/a3ef52e86))
- **terminal:** Subagent hooks no longer mask a pending question ([3da1cc804](https://github.com/debuglebowski/slayzone/commit/3da1cc804))
- **transport:** Rebuild hub client when its token changes ([0d9a671a0](https://github.com/debuglebowski/slayzone/commit/0d9a671a0))
- **ui:** Enlarge spinner for background-state tasks too ([b00e18d8e](https://github.com/debuglebowski/slayzone/commit/b00e18d8e))
- **terminal:** Evict stale agent-tree on pty exit so the spinner can't stick ([799aee60f](https://github.com/debuglebowski/slayzone/commit/799aee60f))
- **processes:** Sweep leader's process group on unplanned exit ([249c00b5f](https://github.com/debuglebowski/slayzone/commit/249c00b5f))
- **processes:** Verify process group actually empties before reporting exit ([18629d0a2](https://github.com/debuglebowski/slayzone/commit/18629d0a2))
- **task-terminals:** Exclude done/canceled tasks from auto-restore ([e91271678](https://github.com/debuglebowski/slayzone/commit/e91271678))
- **task:** Stop task tabs freezing on the loading skeleton forever ([90ed46166](https://github.com/debuglebowski/slayzone/commit/90ed46166))
- **processes:** Sweep pid HISTORY, not just current pid, before respawn ([e276c2751](https://github.com/debuglebowski/slayzone/commit/e276c2751))
- **processes:** Re-resolve project-scoped process cwd from live project path ([3401dbfea](https://github.com/debuglebowski/slayzone/commit/3401dbfea))
- **theme:** Force the color scheme instead of inverting the page ([2e7b439cf](https://github.com/debuglebowski/slayzone/commit/2e7b439cf))
- **worktrees:** Keep relative symlinks when copying ignored files ([b303707b8](https://github.com/debuglebowski/slayzone/commit/b303707b8))
- **app:** Clear every hub-side env var before spawning the desktop hub ([72aff39ab](https://github.com/debuglebowski/slayzone/commit/72aff39ab))
- **hub:** B14 reuses an existing secret; create --public-address needs --bind ([e668920e4](https://github.com/debuglebowski/slayzone/commit/e668920e4))
- **computer:** Refuse plaintext ws:// in every hubUrls entry ([9db90499f](https://github.com/debuglebowski/slayzone/commit/9db90499f))
- **hub:** /health withholds host fields from forwarded requests on a reachable hub ([66b57281a](https://github.com/debuglebowski/slayzone/commit/66b57281a))
- **platform:** Write a secret-bearing service unit via an owner-only temp file ([17bf36f7b](https://github.com/debuglebowski/slayzone/commit/17bf36f7b))
- **storage:** Carry project icons across the upgrade ([e436b03ab](https://github.com/debuglebowski/slayzone/commit/e436b03ab))
- **release:** Ship computer bundle, unpack bindings, smoke packaged app ([60d7953fa](https://github.com/debuglebowski/slayzone/commit/60d7953fa))
- **backup:** Start auto-backup at hub boot; Unlimited keeps every backup ([194e2c080](https://github.com/debuglebowski/slayzone/commit/194e2c080))
- **worktrees:** Keep the branch on worktree removal unless asked ([95b0834fd](https://github.com/debuglebowski/slayzone/commit/95b0834fd))
- **storage:** Migrate only under the instance lock; atomic import; fail loudly ([06dad0241](https://github.com/debuglebowski/slayzone/commit/06dad0241))
- **computer:** Cover symlinked project parents in the local jail ([0ab91bbf9](https://github.com/debuglebowski/slayzone/commit/0ab91bbf9))
- **transport:** /api/hub/users is admin-only on a login hub (T-08) ([b4953480f](https://github.com/debuglebowski/slayzone/commit/b4953480f))
- **hub:** Start integration pull-sync pollers at boot ([f5ee28464](https://github.com/debuglebowski/slayzone/commit/f5ee28464))
- **cli:** Refresh the Windows slay copy on launch ([ff51642de](https://github.com/debuglebowski/slayzone/commit/ff51642de))
- **hub:** Add role to test principal (T-08 x T-04 merge) ([3c385acc7](https://github.com/debuglebowski/slayzone/commit/3c385acc7))
- **db:** Migrate v145 databases that hold orphan ledger rows ([1e302eeda](https://github.com/debuglebowski/slayzone/commit/1e302eeda))
- **hub:** Don't start integration pollers when integrations are switched off ([739756c75](https://github.com/debuglebowski/slayzone/commit/739756c75))
- **task:** Stop hidden-tab selects dropping tasks to Inbox ([1c764366a](https://github.com/debuglebowski/slayzone/commit/1c764366a))
- **tasks:** Bulk status menu offers only statuses all projects share ([9fd36b747](https://github.com/debuglebowski/slayzone/commit/9fd36b747))
- **tasks:** Route bulk task ops + undo to each owning hub ([f7eac7232](https://github.com/debuglebowski/slayzone/commit/f7eac7232))
- **tasks:** Undo of Complete & Close Tab restores task + tab ([2decdbe22](https://github.com/debuglebowski/slayzone/commit/2decdbe22))
- **hub:** Never POST to a client-supplied Convex URL (T-99) ([#121](https://github.com/debuglebowski/slayzone/pull/121))
- Task/project ids never escape into a path (T-104) ([#129](https://github.com/debuglebowski/slayzone/pull/129))
- **hub:** A bad processes.* input is an error response, never a hub exit (T-102) ([#128](https://github.com/debuglebowski/slayzone/pull/128))
- **hub:** Upload procedures never copy hub-local files to a user (T-107) ([#132](https://github.com/debuglebowski/slayzone/pull/132))
- **release:** Windows packaged hub loads better-sqlite3 ([b69ec3741](https://github.com/debuglebowski/slayzone/commit/b69ec3741))
- **integrations:** Don't push temp tasks; re-sync only on synced fields ([941a294b2](https://github.com/debuglebowski/slayzone/commit/941a294b2))
- **diagnostics:** Host-bound blob dir; hub prunes its own ([e4290f27a](https://github.com/debuglebowski/slayzone/commit/e4290f27a))
- **build:** Fail Node bundles on unresolvable runtime imports ([6daeb7e1a](https://github.com/debuglebowski/slayzone/commit/6daeb7e1a))
- **diagnostics:** Host-bound blob dir; hub prunes its own ([cfc309ea0](https://github.com/debuglebowski/slayzone/commit/cfc309ea0))
- **build:** Fail Node bundles on unresolvable runtime imports ([a6dada08b](https://github.com/debuglebowski/slayzone/commit/a6dada08b))
- **task:** Unprompted claude session no longer resumes as expired ([7bbb79b2d](https://github.com/debuglebowski/slayzone/commit/7bbb79b2d))
- **task:** Never-prompted claude session starts fresh, not expired ([fa3d40123](https://github.com/debuglebowski/slayzone/commit/fa3d40123))
- **agent-turns:** Never block the hub on git while listing turns ([b05979b33](https://github.com/debuglebowski/slayzone/commit/b05979b33))
- **ui:** Escape on menu-opened dialog no longer locks clicks ([2dcc9ff88](https://github.com/debuglebowski/slayzone/commit/2dcc9ff88))
- **integrations:** Github push-on-edit respects one-way sync ([d12d74936](https://github.com/debuglebowski/slayzone/commit/d12d74936))
- **computer-transport:** Refuse 2nd live process claiming same computer id ([5994db481](https://github.com/debuglebowski/slayzone/commit/5994db481))
- **app:** Quit watchdog + no hub/computer respawn during quit ([3f22d9ec5](https://github.com/debuglebowski/slayzone/commit/3f22d9ec5))
- **transport:** Pace connects to an unreachable hub; boot telemetry ([b8a3af602](https://github.com/debuglebowski/slayzone/commit/b8a3af602))
- **dev:** App + dev server always end together ([08f94da8b](https://github.com/debuglebowski/slayzone/commit/08f94da8b))
- **editor:** Clickable links in markdown + PDF previews ([cb449db48](https://github.com/debuglebowski/slayzone/commit/cb449db48))
- **tasks:** ⌘⇧D complete + undo flip all states at once ([efffbd6b0](https://github.com/debuglebowski/slayzone/commit/efffbd6b0))
- **search:** Palette list grows to window, no fixed cap ([6c2886e74](https://github.com/debuglebowski/slayzone/commit/6c2886e74))
- **browser:** MV3 extensions get tabs, OPFS and one copy per ID ([c59011787](https://github.com/debuglebowski/slayzone/commit/c59011787))
- **transport,hub:** Request body limits that actually apply ([3f11bcf03](https://github.com/debuglebowski/slayzone/commit/3f11bcf03))
- **build:** Unpack node-gyp-build so packaged ws uses native bufferutil ([177735f5b](https://github.com/debuglebowski/slayzone/commit/177735f5b))
- **credentials:** Async safeStorage API (sync deprecated in Electron 45) ([6fc84017a](https://github.com/debuglebowski/slayzone/commit/6fc84017a))
- **diagnostics:** Flush queued events on exit and quit ([e5389b065](https://github.com/debuglebowski/slayzone/commit/e5389b065))
- **ai-config:** ListProviders returns enabled as boolean ([4ab46ce12](https://github.com/debuglebowski/slayzone/commit/4ab46ce12))
- **test:** Trigger-dedupe test ran as shell cmd in run-all.sh ([2d2b162bd](https://github.com/debuglebowski/slayzone/commit/2d2b162bd))
- **transport:** Owner-filter loadBoardRows nextTaskIds ([61d3e1a16](https://github.com/debuglebowski/slayzone/commit/61d3e1a16))
- **computer:** Node-pty spawn-helper path in packaged app ([a32d3edac](https://github.com/debuglebowski/slayzone/commit/a32d3edac))

### 💅 Refactors

- **transport:** Drain tRPC-convertible window.api call sites ([ac7d498b1](https://github.com/debuglebowski/slayzone/commit/ac7d498b1))
- **app:** Drop legacy renderer IPC ([e1d3829bb](https://github.com/debuglebowski/slayzone/commit/e1d3829bb))
- **home:** Extract @slayzone/home shared package (panel hooks) ([04d5619fd](https://github.com/debuglebowski/slayzone/commit/04d5619fd))
- **home:** Canonical app renders the shared HomeDetail (no drift) ([f37d1833b](https://github.com/debuglebowski/slayzone/commit/f37d1833b))
- **sidebar:** Extract AppSidebar into @slayzone/sidebar ([066ae29d6](https://github.com/debuglebowski/slayzone/commit/066ae29d6))
- **task:** Extract startup purge to server layer + port its test ([3b6033d2e](https://github.com/debuglebowski/slayzone/commit/3b6033d2e))
- **ipc:** Delete 12 dead domain IPC handler files (Phase 4 tier 1) ([9c809e8d0](https://github.com/debuglebowski/slayzone/commit/9c809e8d0))
- **ipc:** Remove dead IPC registrars from the 5 mixed handler files (Phase 4 tier 2) ([f8066e227](https://github.com/debuglebowski/slayzone/commit/f8066e227))
- **agent-panels:** Extract to @slayzone/agent-panels pkg ([02b401c89](https://github.com/debuglebowski/slayzone/commit/02b401c89))
- **app-shell:** Extract useExplodeMode + AppHeaderActions to @slayzone/app-shell ([62c463683](https://github.com/debuglebowski/slayzone/commit/62c463683))
- Extract leaderboard, search, tabs & key-recorder into shared domain pkgs ([a0550047a](https://github.com/debuglebowski/slayzone/commit/a0550047a))
- **ipc:** Rename trimmed handler files to reflect their host-helper role ([35a8b4dd9](https://github.com/debuglebowski/slayzone/commit/35a8b4dd9))
- **cli:** Unify task-id resolution w/ session-id fallback ([6eb119e04](https://github.com/debuglebowski/slayzone/commit/6eb119e04))
- **terminal:** Warm-pool DB access behind WarmPoolDataOps seam ([bee7830d7](https://github.com/debuglebowski/slayzone/commit/bee7830d7))
- **processes:** DB writes behind ProcessPersistence seam ([fe266ecbe](https://github.com/debuglebowski/slayzone/commit/fe266ecbe))
- **terminal:** Chat queue DB access behind ChatQueueData seam ([97b62dd2e](https://github.com/debuglebowski/slayzone/commit/97b62dd2e))
- **terminal:** Chat runtime DB access behind ChatDataOps seam ([63af5e9c4](https://github.com/debuglebowski/slayzone/commit/63af5e9c4))
- **worktrees:** Policy DB reads behind WorktreePolicyOps seam ([0e3fc0a7c](https://github.com/debuglebowski/slayzone/commit/0e3fc0a7c))
- **terminal:** Pty runtime DB access behind PtySessionLedger seam ([76bfadd77](https://github.com/debuglebowski/slayzone/commit/76bfadd77))
- **task:** Worktree git/fs exec behind WorktreeExecAdapters seam ([98c5a83c0](https://github.com/debuglebowski/slayzone/commit/98c5a83c0))
- **hub:** Rename @slayzone/server package + folder to @slayzone/hub ([3bed08d05](https://github.com/debuglebowski/slayzone/commit/3bed08d05))
- **runners:** Rename fleet→runner-transport; unify backend settings; enforce per-hub auth ([db2ce61ce](https://github.com/debuglebowski/slayzone/commit/db2ce61ce))
- **runners:** Runner transport always-on — remove the "enable runner mode" concept ([26c3a99cf](https://github.com/debuglebowski/slayzone/commit/26c3a99cf))
- **platform:** Anchor all state to SLAYZONE_ROOT/storage ([a4c6057e5](https://github.com/debuglebowski/slayzone/commit/a4c6057e5))
- **runner:** Single config file + reject plaintext ws:// in remote mode ([0626057eb](https://github.com/debuglebowski/slayzone/commit/0626057eb))
- **integrations:** Gate plaintext credentials on cipher availability ([8840bda32](https://github.com/debuglebowski/slayzone/commit/8840bda32))
- **cli:** Decouple cliAuthor, read SLAYZONE_AGENT_ID ([c109a9af4](https://github.com/debuglebowski/slayzone/commit/c109a9af4))
- **env:** Derive all data paths from SLAYZONE_ROOT; finish var renames ([0156d82b5](https://github.com/debuglebowski/slayzone/commit/0156d82b5))
- **platform:** Rename mcp-server-port concept to SLAYZONE_SERVER_* ([67c7d45c4](https://github.com/debuglebowski/slayzone/commit/67c7d45c4))
- **platform:** Drop 4 SLAYZONE_* env vars ([a1ad81974](https://github.com/debuglebowski/slayzone/commit/a1ad81974))
- **platform:** Merge host cap+REST servers into one bridge ([72fc52a12](https://github.com/debuglebowski/slayzone/commit/72fc52a12))
- **worktrees:** Drop SLAYZONE_DISABLE_CLONEFILE escape-hatch ([505325739](https://github.com/debuglebowski/slayzone/commit/505325739))
- **runner:** Drop SLAYZONE_RUNNER_CREDENTIALS_DIR knob ([d405be077](https://github.com/debuglebowski/slayzone/commit/d405be077))
- **platform:** Derive sidecar socket from SLAYZONE_ROOT ([ea0097128](https://github.com/debuglebowski/slayzone/commit/ea0097128))
- **runner:** Drop SLAYZONE_RUNNER_ALLOWED_ROOTS env channel ([b78aa9ccd](https://github.com/debuglebowski/slayzone/commit/b78aa9ccd))
- **settings:** Fold Add forms into Hubs/Runners tables ([4f89ba910](https://github.com/debuglebowski/slayzone/commit/4f89ba910))
- **settings:** Move Hubs save button full-width below table ([0c4314068](https://github.com/debuglebowski/slayzone/commit/0c4314068))
- **hub:** Collapse to one mode-driven listener/port ([6b57c0a98](https://github.com/debuglebowski/slayzone/commit/6b57c0a98))
- **hooks:** Channel-safe benign notify.sh + hub/runner loopback relay ([3da8083f3](https://github.com/debuglebowski/slayzone/commit/3da8083f3))
- **hooks:** Rename channel → release channel for hook attribution ([827713859](https://github.com/debuglebowski/slayzone/commit/827713859))
- **env:** Authority-only hub address + fail-closed spawn env sanitize ([b22b8c7b6](https://github.com/debuglebowski/slayzone/commit/b22b8c7b6))
- **env:** SLAYZONE_BRIDGE_URL → SLAYZONE_DESKTOP_BRIDGE_ADDRESS ([3fae3223f](https://github.com/debuglebowski/slayzone/commit/3fae3223f))
- **env:** SLAYZONE_HOOK_CONTEXT → SLAYZONE_AGENT_HOOK_CONTEXT ([9852c9f78](https://github.com/debuglebowski/slayzone/commit/9852c9f78))
- **env:** SLAYZONE_RUNNER_JOIN_TOKEN → SLAYZONE_HUB_JOIN_TOKEN ([9e7214656](https://github.com/debuglebowski/slayzone/commit/9e7214656))
- **env:** SLAYZONE_HUB_RUNNER_TRANSPORT_SECRET → SLAYZONE_HUB_AUTH_SECRET ([d85d907cd](https://github.com/debuglebowski/slayzone/commit/d85d907cd))
- **env:** Retire SLAYZONE_RUNNER_JOIN_TOKEN outright, no alias ([261158d9b](https://github.com/debuglebowski/slayzone/commit/261158d9b))
- **env:** Remove SLAYZONE_DB_PATH — DB path derives from ROOT ([b7ee06cd6](https://github.com/debuglebowski/slayzone/commit/b7ee06cd6))
- **env:** Drop SLAYZONE_ALLOW_PLAINTEXT_CREDENTIALS from manifest ([65e99b1d9](https://github.com/debuglebowski/slayzone/commit/65e99b1d9))
- **pty:** Log the Esc key, not every escape byte ([a7edcc7e9](https://github.com/debuglebowski/slayzone/commit/a7edcc7e9))
- **hub:** The hub owns the shared database, the desktop opens none ([daf8d3bb4](https://github.com/debuglebowski/slayzone/commit/daf8d3bb4))
- **settings:** Draw the runner rail with borders, not box glyphs ([9a1fed5af](https://github.com/debuglebowski/slayzone/commit/9a1fed5af))
- **lint:** Clear 519 mechanical biome warnings across 123 files ([bfcfc7064](https://github.com/debuglebowski/slayzone/commit/bfcfc7064))
- **e2e:** Declare suite-wide window globals in one place ([8c5096308](https://github.com/debuglebowski/slayzone/commit/8c5096308))
- **runner:** Cut provisioning, rename runner packages to computer ([dcc652a0b](https://github.com/debuglebowski/slayzone/commit/dcc652a0b))
- **computer:** Rename the wire and tRPC surface to computers ([32b7c4439](https://github.com/debuglebowski/slayzone/commit/32b7c4439))
- **computer:** Migration v163 renames the runner tables ([5c6911e76](https://github.com/debuglebowski/slayzone/commit/5c6911e76))
- **computer:** Rename every runner symbol and file to computer ([d6e71e684](https://github.com/debuglebowski/slayzone/commit/d6e71e684))
- **computer:** Rename env vars, service artifacts and CLI surface ([f37c0f817](https://github.com/debuglebowski/slayzone/commit/f37c0f817))
- **computer:** Finish the rename in prose, docs and release scripts ([639e6eec3](https://github.com/debuglebowski/slayzone/commit/639e6eec3))
- **computer:** Last runner identifiers — runnerId, protocol + key consts ([435eaf783](https://github.com/debuglebowski/slayzone/commit/435eaf783))
- **computer:** Rename the RUNNER_* stragglers the codemod could not see ([73c396e6a](https://github.com/debuglebowski/slayzone/commit/73c396e6a))
- **client-settings:** Rename client-settings.json to client.config.json ([b4d4fa4af](https://github.com/debuglebowski/slayzone/commit/b4d4fa4af))
- **client:** Rename boot-config/hub-tokens/host-id files to the owner.what pattern ([44cb2e0f3](https://github.com/debuglebowski/slayzone/commit/44cb2e0f3))
- **db:** Name databases slayzone.<what>.sqlite ([8a8f3089b](https://github.com/debuglebowski/slayzone/commit/8a8f3089b))
- **hub:** ⚠️  Remove hub identity and all certificate pinning (T-21) ([#115](https://github.com/debuglebowski/slayzone/pull/115))
- **terminal:** Warm agents boot with a reserved task id, drop SLAYZONE_SESSION_ID ([#137](https://github.com/debuglebowski/slayzone/pull/137))

### 📖 Documentation

- **plan:** Record home-tab progress + audited sidebar extraction plan ([2e95adbae](https://github.com/debuglebowski/slayzone/commit/2e95adbae))
- Ipc-handler-deletion plan ([254c2afb2](https://github.com/debuglebowski/slayzone/commit/254c2afb2))
- **agent-sessions:** Add slice 3 detailed design ([6e3d2cd52](https://github.com/debuglebowski/slayzone/commit/6e3d2cd52))
- Plan for shared package version + drift guard ([13d49e7cd](https://github.com/debuglebowski/slayzone/commit/13d49e7cd))
- **slay:** Clarify task-id auto-resolution + SLAYZONE_SESSION_ID fallback ([4f93b48df](https://github.com/debuglebowski/slayzone/commit/4f93b48df))
- **env:** State the `_URL` carve-out as rule 6 + guard it in the manifest test ([84fa89646](https://github.com/debuglebowski/slayzone/commit/84fa89646))
- **env:** Correct SLAYZONE_HUB_AUTH_SECRET comments to name the real config key ([98c04c900](https://github.com/debuglebowski/slayzone/commit/98c04c900))
- Drop the caveman section from CLAUDE.md, align the dev-flags table ([8153e9fa1](https://github.com/debuglebowski/slayzone/commit/8153e9fa1))
- **env:** Add plans/env-vars.html — per-app env var reference ([281ab69eb](https://github.com/debuglebowski/slayzone/commit/281ab69eb))
- **env:** Required column + filter, column-layout explanations, compact filter bar ([c61678715](https://github.com/debuglebowski/slayzone/commit/c61678715))
- **exec:** Write down the hub-local vs workspace boundary ([1b2b230d0](https://github.com/debuglebowski/slayzone/commit/1b2b230d0))
- **runner:** Drop stale in-process-fallback line from exec-proxies ([30249372d](https://github.com/debuglebowski/slayzone/commit/30249372d))
- **plans:** Runner identity — one truth, with what deviated ([49bce9a5f](https://github.com/debuglebowski/slayzone/commit/49bce9a5f))
- Update data location and add the v0.35.0 upgrade notes ([0fc207a8f](https://github.com/debuglebowski/slayzone/commit/0fc207a8f))

### 📦 Build

- **e2e:** Typecheck the e2e tree, and fix the 175 errors it found ([6eed15cf2](https://github.com/debuglebowski/slayzone/commit/6eed15cf2))
- Node-linker=hoisted in .npmrc ([a47b00f20](https://github.com/debuglebowski/slayzone/commit/a47b00f20))
- **hub:** Ship the web UI in the published tarball (T-32) ([06aff5bca](https://github.com/debuglebowski/slayzone/commit/06aff5bca))
- **hub:** Node-pty and ws natives optional in the published hub (T-30) ([#122](https://github.com/debuglebowski/slayzone/pull/122))
- **app:** Ship only runtime node_modules (asar node_modules 361 → 17.5 MB) ([#159](https://github.com/debuglebowski/slayzone/pull/159))

### 🏡 Chore

- **nix:** Update sources to 0.35.0 ([ec14dc293](https://github.com/debuglebowski/slayzone/commit/ec14dc293))
- **ci:** Enforce electron-free server boundary guard ([3c068cc71](https://github.com/debuglebowski/slayzone/commit/3c068cc71))
- **release:** Share one version across all packages + drift guard ([6f667b7c4](https://github.com/debuglebowski/slayzone/commit/6f667b7c4))
- **release:** V0.36.0-beta.1 ([d718c7c14](https://github.com/debuglebowski/slayzone/commit/d718c7c14))
- **release:** V0.36.0-beta.2 ([1e3e84ea8](https://github.com/debuglebowski/slayzone/commit/1e3e84ea8))
- **release:** V0.36.0-beta.3 ([2a0facbed](https://github.com/debuglebowski/slayzone/commit/2a0facbed))
- **lint:** Exempt *.test.ts from side-car electron-import guard ([4c4d8a3fa](https://github.com/debuglebowski/slayzone/commit/4c4d8a3fa))
- **release:** V0.36.0-beta.4 ([da7204dd6](https://github.com/debuglebowski/slayzone/commit/da7204dd6))
- **release:** V0.36.0-beta.5 ([956304ce7](https://github.com/debuglebowski/slayzone/commit/956304ce7))
- **release:** V0.36.0-beta.6 ([c84adb461](https://github.com/debuglebowski/slayzone/commit/c84adb461))
- **release:** V0.36.0-beta.7 ([d10c0b26a](https://github.com/debuglebowski/slayzone/commit/d10c0b26a))
- **release:** Publish @slayzone/cli alongside hub and runner ([c84948723](https://github.com/debuglebowski/slayzone/commit/c84948723))
- **release:** V0.36.0-beta.8 ([a46244fd9](https://github.com/debuglebowski/slayzone/commit/a46244fd9))
- **release:** V0.36.0-beta.9 ([34b51c5a6](https://github.com/debuglebowski/slayzone/commit/34b51c5a6))
- **release:** V0.36.0-beta.10 ([6ce312c96](https://github.com/debuglebowski/slayzone/commit/6ce312c96))
- **release:** V0.36.0-beta.11 ([da9d89106](https://github.com/debuglebowski/slayzone/commit/da9d89106))
- Untrack e2e scratch dir committed by mistake ([f7db9e9ac](https://github.com/debuglebowski/slayzone/commit/f7db9e9ac))
- **release:** V0.36.0-beta.12 ([e148666c6](https://github.com/debuglebowski/slayzone/commit/e148666c6))
- **release:** V0.36.0-beta.13 ([447107dc6](https://github.com/debuglebowski/slayzone/commit/447107dc6))
- **release:** V0.36.0-beta.14 ([85a6da6c3](https://github.com/debuglebowski/slayzone/commit/85a6da6c3))
- **release:** V0.36.0-beta.15 ([1f05f475f](https://github.com/debuglebowski/slayzone/commit/1f05f475f))
- **format:** Apply biome format repo-wide + gate it in lint ([95471269b](https://github.com/debuglebowski/slayzone/commit/95471269b))
- **lint:** Make `pnpm lint` green again ([064d310f3](https://github.com/debuglebowski/slayzone/commit/064d310f3))
- **release:** V0.36.0-beta.16 ([b9d5f72c1](https://github.com/debuglebowski/slayzone/commit/b9d5f72c1))
- **release:** V0.36.0-beta.17 ([28ea6e501](https://github.com/debuglebowski/slayzone/commit/28ea6e501))
- Ignore leftover e2e second-hub stores ([3311cb061](https://github.com/debuglebowski/slayzone/commit/3311cb061))
- Update docs and scripts for the hub switches ([42cf55eb0](https://github.com/debuglebowski/slayzone/commit/42cf55eb0))
- **ci:** Rename publish workflow to publish-npm.yml ([7ada6d054](https://github.com/debuglebowski/slayzone/commit/7ada6d054))
- **release:** V0.36.0-beta.18 ([07c2eab78](https://github.com/debuglebowski/slayzone/commit/07c2eab78))
- **ci:** Run test:unit + full lint in CI, register every test file ([632fb61f0](https://github.com/debuglebowski/slayzone/commit/632fb61f0))
- **release:** V0.36.0-beta.19 ([e01dc5f14](https://github.com/debuglebowski/slayzone/commit/e01dc5f14))
- **lint:** Ban blocking child-process calls in hub code ([711a8eddb](https://github.com/debuglebowski/slayzone/commit/711a8eddb))
- **release:** V0.36.0-beta.20 ([c0ea41576](https://github.com/debuglebowski/slayzone/commit/c0ea41576))
- **release:** V0.36.0-beta.21 ([3a8fc6cc2](https://github.com/debuglebowski/slayzone/commit/3a8fc6cc2))

### ✅ Tests

- **e2e:** Strip ELECTRON_*/SLAYZONE_* env leaks in launch fixture ([7f8db870c](https://github.com/debuglebowski/slayzone/commit/7f8db870c))
- **e2e:** Fix e2e:spy-app-dep arg passing in 65/50 ([80ec59a0e](https://github.com/debuglebowski/slayzone/commit/80ec59a0e))
- **e2e:** Kill genuine flakiness in 93-artifacts (rAF + auto-expand races) ([ab4818a9c](https://github.com/debuglebowski/slayzone/commit/ab4818a9c))
- **e2e:** Fix flaky failures — gpg-sign cascade, tight timeouts, repo contamination, races ([720de5389](https://github.com/debuglebowski/slayzone/commit/720de5389))
- **tags:** Port handler coverage to tags router contract test ([fd77c0b15](https://github.com/debuglebowski/slayzone/commit/fd77c0b15))
- **settings,projects,task-terminals:** Port handler coverage to router contract tests ([def5bea01](https://github.com/debuglebowski/slayzone/commit/def5bea01))
- **file-editor,automations:** Port handler coverage to router contract tests ([0f7ca2e75](https://github.com/debuglebowski/slayzone/commit/0f7ca2e75))
- **history:** Port cross-domain task+tags+history coverage to router test ([0f9b57fb5](https://github.com/debuglebowski/slayzone/commit/0f9b57fb5))
- **worktrees,agent-turns:** Port handler coverage to router contract tests ([9171ef335](https://github.com/debuglebowski/slayzone/commit/9171ef335))
- **task,integrations,template:** Port handler coverage to router contract tests ([ca5ea9fe9](https://github.com/debuglebowski/slayzone/commit/ca5ea9fe9))
- **ai-config:** Port 6 handler-test suites to one router contract test ([ac815beff](https://github.com/debuglebowski/slayzone/commit/ac815beff))
- **e2e:** Deterministic open-by-id + reset-lock retry ([0643cd4d1](https://github.com/debuglebowski/slayzone/commit/0643cd4d1))
- **e2e:** Deterministic task-open + board-surface fixtures to kill load flakes ([d74419bc1](https://github.com/debuglebowski/slayzone/commit/d74419bc1))
- **e2e:** Harden 75 browser-view nav — re-issue navigate per attempt ([b56b75a64](https://github.com/debuglebowski/slayzone/commit/b56b75a64))
- **e2e:** Reclaim stale quarantines — zoom-sync + panels reserved-shortcut ([695ce84b6](https://github.com/debuglebowski/slayzone/commit/695ce84b6))
- **e2e:** Reclaim context-manager-sync quarantine ([e1cce62a1](https://github.com/debuglebowski/slayzone/commit/e1cce62a1))
- **task:** Integration-test the artifact watcher fs.watch→event path ([f2bb6382c](https://github.com/debuglebowski/slayzone/commit/f2bb6382c))
- **e2e:** Reclaim context-manager "create computer skill" test (62) ([fc9aa1c91](https://github.com/debuglebowski/slayzone/commit/fc9aa1c91))
- **e2e:** Migrate context-manager "repair invalid frontmatter" test (62) ([779186d0f](https://github.com/debuglebowski/slayzone/commit/779186d0f))
- **e2e:** Remove obsolete library-skill help-card test (62) ([6f1f55f74](https://github.com/debuglebowski/slayzone/commit/6f1f55f74))
- **e2e:** Migrate project-side CM fixture helpers + drop obsolete help-card test ([d981a2499](https://github.com/debuglebowski/slayzone/commit/d981a2499))
- **e2e:** Re-enable project-local skill filesystem-sync test (62) ([ab5a733d5](https://github.com/debuglebowski/slayzone/commit/ab5a733d5))
- **e2e:** Document MCP-columns test as migrate-pending (62) ([e0bd86e50](https://github.com/debuglebowski/slayzone/commit/e0bd86e50))
- **projects,sidebar:** Fix stale import paths exposed by the harness repair ([080bb5e2d](https://github.com/debuglebowski/slayzone/commit/080bb5e2d))
- **diagnostics,terminal:** Fix two keeper suites exposed by the harness repair ([5748b9e13](https://github.com/debuglebowski/slayzone/commit/5748b9e13))
- **e2e:** Remove gemini tests; drop stale "parallel" reclaim assumption ([ce41c12e1](https://github.com/debuglebowski/slayzone/commit/ce41c12e1))
- **projects,cli:** Fix task-automation async race + cli-rest stale imports/db ([29b23e23a](https://github.com/debuglebowski/slayzone/commit/29b23e23a))
- **diagnostics:** Deterministic write-queue flush (fix full-suite flake) ([aa48e2c81](https://github.com/debuglebowski/slayzone/commit/aa48e2c81))
- **diagnostics:** Poll DB for events instead of fixed sleep (full-suite robust) ([9eb619d0f](https://github.com/debuglebowski/slayzone/commit/9eb619d0f))
- **e2e:** Migrate resume-command opts tests via createPty capture + idle-gate ([ffc61a080](https://github.com/debuglebowski/slayzone/commit/ffc61a080))
- **e2e:** Migrate codex-resume via idle-gate start (27) ([b34896686](https://github.com/debuglebowski/slayzone/commit/b34896686))
- **e2e:** Migrate opencode CLI integration via idle-gate start (49) ([6a6d18380](https://github.com/debuglebowski/slayzone/commit/6a6d18380))
- **e2e:** Unskip stale quarantines; precise reasons for the rest ([6cab59cf0](https://github.com/debuglebowski/slayzone/commit/6cab59cf0))
- **e2e:** Unskip codex session-id tests (97); remove untestable cursor CLI (47) ([ca4e8b421](https://github.com/debuglebowski/slayzone/commit/ca4e8b421))
- **e2e:** Unskip web-panel/CM/session specs; add createPty kill-capture ([fad8887cb](https://github.com/debuglebowski/slayzone/commit/fad8887cb))
- **e2e:** Unskip remaining quarantined specs — zero skips ([b9f66d627](https://github.com/debuglebowski/slayzone/commit/b9f66d627))
- **transport:** Assert agent-hook via agentLifecycle, not legacyBroadcast ([076af113e](https://github.com/debuglebowski/slayzone/commit/076af113e))
- **wave1:** Register hub/runner-split unit tests in run-all.sh ([9e9077680](https://github.com/debuglebowski/slayzone/commit/9e9077680))
- **wave2:** Register pty-backend + process-backend seam tests ([527db8cf5](https://github.com/debuglebowski/slayzone/commit/527db8cf5))
- **fleet:** Fleet-on loopback e2e — enroll → bind → remote pty exec ([73a65ef35](https://github.com/debuglebowski/slayzone/commit/73a65ef35))
- **hub:** Isolated hub↔runner install-handshake test ([616d66009](https://github.com/debuglebowski/slayzone/commit/616d66009))
- **supervisor:** Align parent-death test to derived DB path ([7027b035e](https://github.com/debuglebowski/slayzone/commit/7027b035e))
- Align port-rename specs, fixtures, and env-var references ([76beb0ab3](https://github.com/debuglebowski/slayzone/commit/76beb0ab3))
- **e2e:** Run runner-ON by default ([255b17c77](https://github.com/debuglebowski/slayzone/commit/255b17c77))
- **terminal:** Assert the atlas reactivate handler ran, not that it re-fit ([ff009626d](https://github.com/debuglebowski/slayzone/commit/ff009626d))
- **e2e:** Give the second hub its own runner in the federation pty spec ([256a84a8d](https://github.com/debuglebowski/slayzone/commit/256a84a8d))
- **e2e:** Fix two real determinism bugs behind the load flakes ([c1e336c4a](https://github.com/debuglebowski/slayzone/commit/c1e336c4a))
- **e2e:** Attribute main-window loss to the spec that caused it ([323dc2045](https://github.com/debuglebowski/slayzone/commit/323dc2045))
- **e2e:** Run the full suite by group, not by worker count ([e3bc2a5a4](https://github.com/debuglebowski/slayzone/commit/e3bc2a5a4))
- **e2e:** Campaign tooling for multi-run flake diagnosis ([8033533ff](https://github.com/debuglebowski/slayzone/commit/8033533ff))
- **e2e:** Wait on the real load-completion signal, not the URL ([ecdeb171a](https://github.com/debuglebowski/slayzone/commit/ecdeb171a))
- **e2e:** Authenticate to standalone hubs; fix bad-path fixture ([5a36ac116](https://github.com/debuglebowski/slayzone/commit/5a36ac116))
- **worktrees:** Don't depend on the machine's init.defaultBranch ([c1a65dada](https://github.com/debuglebowski/slayzone/commit/c1a65dada))
- **worktrees:** Set a git identity; CI runners have none ([f9363a51b](https://github.com/debuglebowski/slayzone/commit/f9363a51b))
- Keep hub-discovery out of the hosted gate; isolate its sweep tests ([50dcdbd1a](https://github.com/debuglebowski/slayzone/commit/50dcdbd1a))
- Put hub-discovery back in the hosted gate ([5ee9ea871](https://github.com/debuglebowski/slayzone/commit/5ee9ea871))
- **e2e:** Push from onStarted in the chat-queue broadcast spec ([e93d0fa97](https://github.com/debuglebowski/slayzone/commit/e93d0fa97))
- **hub:** Disabled-account tests open the renamed auth DB ([05f885ed9](https://github.com/debuglebowski/slayzone/commit/05f885ed9))
- **agent-hooks:** Mock the agent tree in the notify.sh round-trip ([f6c379363](https://github.com/debuglebowski/slayzone/commit/f6c379363))
- Repair red unit suites ([4f15330dc](https://github.com/debuglebowski/slayzone/commit/4f15330dc))
- **terminal:** Size ulimit case to the runner's hard limit ([1d0e5e05e](https://github.com/debuglebowski/slayzone/commit/1d0e5e05e))
- **e2e:** 108 redo from Home — live terminal reclaims body focus ([0d5f25305](https://github.com/debuglebowski/slayzone/commit/0d5f25305))
- **transport:** Access mocks export hubStateRoots ([#134](https://github.com/debuglebowski/slayzone/pull/134))
- **task:** Session switch/delete marks first turns for fresh claude ids ([e0035a21d](https://github.com/debuglebowski/slayzone/commit/e0035a21d))
- **e2e:** Fix stale specs failing on main ([09fa7dc89](https://github.com/debuglebowski/slayzone/commit/09fa7dc89))
- **terminal:** Run chat-handlers.test on migrated harness DB ([74ecbb2b4](https://github.com/debuglebowski/slayzone/commit/74ecbb2b4))
- **file-editor:** Port hook tests to in-memory tRPC harness ([bfa033526](https://github.com/debuglebowski/slayzone/commit/bfa033526))
- Typecheck test files in all remaining packages ([babfd553e](https://github.com/debuglebowski/slayzone/commit/babfd553e))
- **hub:** Trusted-proxy helper declares content-length ([735c7fbe8](https://github.com/debuglebowski/slayzone/commit/735c7fbe8))

### 🎨 Styles

- Reformat files touched by the computer rename ([f9b3de80f](https://github.com/debuglebowski/slayzone/commit/f9b3de80f))
- Biome format (29 files drifted on main) ([c96dd4a1e](https://github.com/debuglebowski/slayzone/commit/c96dd4a1e))
- Import order and line join ([9a2617a49](https://github.com/debuglebowski/slayzone/commit/9a2617a49))
- Biome format test files ([79451c175](https://github.com/debuglebowski/slayzone/commit/79451c175))

### 🤖 CI

- **fleet:** Publish-hub-runner workflow (tag-triggered, inert until NPM_TOKEN) ([9b3b162eb](https://github.com/debuglebowski/slayzone/commit/9b3b162eb))
- **publish:** Npm trusted publishing (OIDC) for hub + runner ([ac0c93e8a](https://github.com/debuglebowski/slayzone/commit/ac0c93e8a))
- Strict hosted-tests gate on Node 24 ([d5e5c9910](https://github.com/debuglebowski/slayzone/commit/d5e5c9910))
- Strict hosted-tests gate on Node 24 ([f79389d98](https://github.com/debuglebowski/slayzone/commit/f79389d98))
- Build web shell before hosted tests ([96bbaece1](https://github.com/debuglebowski/slayzone/commit/96bbaece1))
- Register 4 new suites in test:hosted ([e337b22b7](https://github.com/debuglebowski/slayzone/commit/e337b22b7))
- Renovate + weekly dependency audit + 30-day release-age check ([#142](https://github.com/debuglebowski/slayzone/pull/142))
- Node 24 everywhere, pinned once in .nvmrc ([#144](https://github.com/debuglebowski/slayzone/pull/144))
- **audit:** Decide 11 new advisories; age check ignores pinned-version exemptions ([#153](https://github.com/debuglebowski/slayzone/pull/153))
- **release:** Give the Build step a 6 GB Node heap ([#154](https://github.com/debuglebowski/slayzone/pull/154))
- **renovate:** Keep approval-gated patched packages out of the weekly group ([#155](https://github.com/debuglebowski/slayzone/pull/155))
- Fail lint on new React Compiler skips ([2f4d91e3c](https://github.com/debuglebowski/slayzone/commit/2f4d91e3c))
- **audit:** Drop 25 stale allowlist ids, re-record 3 @lobehub advisories ([9c0bb7ff9](https://github.com/debuglebowski/slayzone/commit/9c0bb7ff9))
- Never cancel an in-progress run when a newer commit arrives ([ba2e9585f](https://github.com/debuglebowski/slayzone/commit/ba2e9585f))

#### ⚠️ Breaking Changes

- **hub:** ⚠️  Per-hub switches replace SLAYZONE_MODE; the hub stops doing TLS ([db054d9fd](https://github.com/debuglebowski/slayzone/commit/db054d9fd))
- **hub:** ⚠️  Remove hub identity and all certificate pinning (T-21) ([#115](https://github.com/debuglebowski/slayzone/pull/115))

### ❤️ Contributors

- Debuglebowski
- Kalle
- Rm

## v0.35.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.34.0...v0.35.0)

### 🚀 Enhancements

- **transport:** Worktrees router (P14 — mega; 84 procedures + 2 subs) ([637394dc](https://github.com/debuglebowski/slayzone/commit/637394dc))
- **transport:** Pty router (P17 — 28 procs + 12 subs, dual-emit) ([b3fe5139](https://github.com/debuglebowski/slayzone/commit/b3fe5139))
- **transport:** Notify subs (P20 — tasks-changed/settings-changed via notifyEvents EventEmitter; replaces 'tasks:changed'/'settings:changed' webContents.send broadcasts) ([3ae97bd8](https://github.com/debuglebowski/slayzone/commit/3ae97bd8))
- **transport:** Ai-config router (P15) ([466581e3](https://github.com/debuglebowski/slayzone/commit/466581e3))
- **transport:** App-level router (P19 — backup/clipboard/screenshot/leaderboard/export-import/usage, 22 handlers) ([e93b1e16](https://github.com/debuglebowski/slayzone/commit/e93b1e16))
- **transport:** Files+shell routers (P19b — 4 handlers) ([a49e7be7](https://github.com/debuglebowski/slayzone/commit/a49e7be7))
- **transport:** Db:feedback router (P19c — 6 handlers) ([94b0e639](https://github.com/debuglebowski/slayzone/commit/94b0e639))
- **transport:** Processes router (P19d — 9 handlers + 4 streaming subs) ([2e03b33c](https://github.com/debuglebowski/slayzone/commit/2e03b33c))
- **transport:** App.meta router (P19e — 6 metadata handlers) ([f60aa802](https://github.com/debuglebowski/slayzone/commit/f60aa802))
- **transport:** App meta+window+auth (P19f — 9 handlers) ([81ec8e12](https://github.com/debuglebowski/slayzone/commit/81ec8e12))
- **transport:** Browser router (P19g — 47 handlers) ([3a9294b6](https://github.com/debuglebowski/slayzone/commit/3a9294b6))
- **transport:** Floating-agent router (P19h — 10 handlers + 3 streaming subs) ([fa556572](https://github.com/debuglebowski/slayzone/commit/fa556572))
- **transport:** Webview tab registry router (P19i — 3 handlers) ([3e6a342e](https://github.com/debuglebowski/slayzone/commit/3e6a342e))
- **terminal:** Auto-classify root cause of xterm focus-loss ([50ccc575](https://github.com/debuglebowski/slayzone/commit/50ccc575))
- **transport:** Task-windows + panel ownership router (P19j — 12 handlers + 5 streaming subs, per-WS windowId on context) ([1a4bdbe7](https://github.com/debuglebowski/slayzone/commit/1a4bdbe7))
- **transport:** Webview devtools (P19k — 3 simple webview handlers) ([13b6f404](https://github.com/debuglebowski/slayzone/commit/13b6f404))
- **transport:** Dialog router (P19l — 1 handler) ([c0df121d](https://github.com/debuglebowski/slayzone/commit/c0df121d))
- **transport:** Full webview router (P19m — 6 webview handlers + onShortcut sub) ([bc3961a5](https://github.com/debuglebowski/slayzone/commit/bc3961a5))
- **transport:** Window.close router (P19n — uses ctx.windowId) ([c5e5589b](https://github.com/debuglebowski/slayzone/commit/c5e5589b))
- **transport:** Browser-view events router (P22 — onEvent/onShortcut/onFocused/onCreateTaskFromLink subs) ([5ab0a67b](https://github.com/debuglebowski/slayzone/commit/5ab0a67b))
- **transport:** Menu router (P21 — 19 menu/app subscriptions, dual-emitted alongside legacy app:* webContents.send broadcasts; coexistence until slice 5) ([24f59330](https://github.com/debuglebowski/slayzone/commit/24f59330))
- **shell:** Bootstrap chromium-fork host skeleton in monorepo ([0badb6f8](https://github.com/debuglebowski/slayzone/commit/0badb6f8))
- **chromium-shell:** TaskDetailsView — title header, panel toggle, fill-width panels ([ef480639](https://github.com/debuglebowski/slayzone/commit/ef480639))
- **transport:** Add feedback tRPC router ([7f1fd539](https://github.com/debuglebowski/slayzone/commit/7f1fd539))
- **layout:** @slayzone/layout renderer-authoritative framework + port TaskDetailsView ([d694a338](https://github.com/debuglebowski/slayzone/commit/d694a338))
- **projects:** ProjectGroups tRPC router + renderer cutover ([5af07d97](https://github.com/debuglebowski/slayzone/commit/5af07d97))
- **pty:** TRPC ackEnsureAlive mutation + onStats/onResizeNeeded subs ([614784e3](https://github.com/debuglebowski/slayzone/commit/614784e3))
- **transport:** Automations.onChanged + telemetry.onIpcEvent subs ([da547e5b](https://github.com/debuglebowski/slayzone/commit/da547e5b))
- **app:** Window-control tRPC mutations (traffic-light + buttons) ([c19a121a](https://github.com/debuglebowski/slayzone/commit/c19a121a))
- **transport:** Type floatingAgent/browser payloads + cutover ([bf3834d1](https://github.com/debuglebowski/slayzone/commit/bf3834d1))
- **chromium-shell:** Light up native browser pane via EmbeddedTabHost ([a7d240bc](https://github.com/debuglebowski/slayzone/commit/a7d240bc))
- **layout:** Engine-owned native-tile occlusion policy + resize strategies ([fdba2c65](https://github.com/debuglebowski/slayzone/commit/fdba2c65))
- **chromium-shell:** Native dialog overlay above the live embedded tab (P4 renderer) ([3155bb6f](https://github.com/debuglebowski/slayzone/commit/3155bb6f))
- **layout:** Drag-rearrange + tabbed panes (P5) ([68832438](https://github.com/debuglebowski/slayzone/commit/68832438))
- **chromium:** Windowless panes + extension-management window (patch 0070) ([d34f27a6](https://github.com/debuglebowski/slayzone/commit/d34f27a6))
- **chromium:** Per-task pooled profiles — different Google login per task (patch 0071) ([840c39a5](https://github.com/debuglebowski/slayzone/commit/840c39a5))
- **chromium:** Extensions modal — chromeless inlay under a React card (patch 0072) ([3d0e9887](https://github.com/debuglebowski/slayzone/commit/3d0e9887))
- **chromium:** Extension bar — see + open each extension in the modal (patch 0073) ([afc7f9de](https://github.com/debuglebowski/slayzone/commit/afc7f9de))
- **chromium:** Extension bar — live re-list on install/uninstall (patch 0074) ([28f5c575](https://github.com/debuglebowski/slayzone/commit/28f5c575))
- **chromium:** Suppress Web Store "Switch to Chrome" + "Restore pages" popups (patch 0075) ([ca898862](https://github.com/debuglebowski/slayzone/commit/ca898862))
- **chromium:** In-pane window.open / target=_blank → adopt as a pane tab (patch 0076) ([142aa87d](https://github.com/debuglebowski/slayzone/commit/142aa87d))
- **chromium:** In-pane window.open popups → pane tab (patch 0077) ([f026d95d](https://github.com/debuglebowski/slayzone/commit/f026d95d))
- **chromium:** Extensions modal — extensions as tabs in the segmented control ([ab67b9f2](https://github.com/debuglebowski/slayzone/commit/ab67b9f2))

### 🔥 Performance

- **search:** Preload Cmd+K chunk, 60ms open anim ([a40626b7](https://github.com/debuglebowski/slayzone/commit/a40626b7))

### 🩹 Fixes

- **terminal:** Keep pane focus on panel resize ([2ed25eec](https://github.com/debuglebowski/slayzone/commit/2ed25eec))
- **task:** Append-only conversation ledger with provenance gate ([ed8ca45a](https://github.com/debuglebowski/slayzone/commit/ed8ca45a))
- **task:** Pre-mint sessionId for fresh PTY spawns + renderer reads from ledger ([b69c56a0](https://github.com/debuglebowski/slayzone/commit/b69c56a0))
- **task:** Funnel updateTask conv-id changes through ledger; correct read SQL ([2bd41bac](https://github.com/debuglebowski/slayzone/commit/2bd41bac))
- **terminal:** Stop conversation-id clobber on app restart ([be8d9cb3](https://github.com/debuglebowski/slayzone/commit/be8d9cb3))
- **terminal:** Self-heal xterm focus-steal ([a9af141c](https://github.com/debuglebowski/slayzone/commit/a9af141c))
- **app:** Restore renderer boot under tRPC providers ([e27c09b9](https://github.com/debuglebowski/slayzone/commit/e27c09b9))
- **tasks:** __slayzone_refreshData invalidates all tRPC queries ([521fa5bd](https://github.com/debuglebowski/slayzone/commit/521fa5bd))
- **task-terminals:** Kill two infinite tRPC mutation loops ([cecf1d75](https://github.com/debuglebowski/slayzone/commit/cecf1d75))
- **ai-config:** Stabilize providers settings-changed listener dep ([35d62bf8](https://github.com/debuglebowski/slayzone/commit/35d62bf8))
- **app:** Pass windowId on the tRPC WS connection ([3f1bd5cb](https://github.com/debuglebowski/slayzone/commit/3f1bd5cb))
- **renderer:** Purge unstable useMutation objects from hook deps + add lint guard ([0534bec3](https://github.com/debuglebowski/slayzone/commit/0534bec3))
- **idle-close:** Panel use keeps idle agent warm ([64d70ffc](https://github.com/debuglebowski/slayzone/commit/64d70ffc))
- **sidebar:** Home icon always opens project kanban ([ee90cdc2](https://github.com/debuglebowski/slayzone/commit/ee90cdc2))
- **worktrees:** Working-tree diff must bypass react-query cache (staleTime:0) ([ae3d4f1c](https://github.com/debuglebowski/slayzone/commit/ae3d4f1c))
- **settings:** Panel-settings reads settings with staleTime:0 (P19) ([5a1a41a0](https://github.com/debuglebowski/slayzone/commit/5a1a41a0))
- **task:** TRPC task mutations fire notifyTasksChanged (P19 slice 5) ([048d77d5](https://github.com/debuglebowski/slayzone/commit/048d77d5))
- **browser:** Project-scope new-task URL fallback ([9b3fa36a](https://github.com/debuglebowski/slayzone/commit/9b3fa36a))
- **browser:** Replay nav-state snapshot to late onEvent subscribers ([655569c4](https://github.com/debuglebowski/slayzone/commit/655569c4))
- **window-api-shim:** Repair typecheck — lost tsconfig paths + drift vs main types ([a12e2066](https://github.com/debuglebowski/slayzone/commit/a12e2066))
- **renderer-app:** Overlay-dialog mode keys on #hash, not ?query ([e0a55786](https://github.com/debuglebowski/slayzone/commit/e0a55786))
- **chromium-shell:** URL bar selects-all on focus (+ Esc to revert) ([d51a4e2b](https://github.com/debuglebowski/slayzone/commit/d51a4e2b))
- **task-terminals:** Focus new-task terminal on attach ([4c29b642](https://github.com/debuglebowski/slayzone/commit/4c29b642))
- **browser:** Prevent WCV navigation from stealing focus ([e02e96f7](https://github.com/debuglebowski/slayzone/commit/e02e96f7))
- **chromium:** Extensions modal — keep shell focused + hide inlay from window managers (patch 0078) ([2749f967](https://github.com/debuglebowski/slayzone/commit/2749f967))

### 💅 Refactors

- **ai-config:** Split SkillMarketplace into hook + panel components ([3d1edd1c](https://github.com/debuglebowski/slayzone/commit/3d1edd1c))
- **ai-config:** Split McpServersPanel into hooks + panels + dialogs ([ec4034a1](https://github.com/debuglebowski/slayzone/commit/ec4034a1))
- **projects:** Split IntegrationsTab into hook + section files ([7b48daec](https://github.com/debuglebowski/slayzone/commit/7b48daec))
- **settings:** Split AiProvidersSettingsTab into hook + view components ([f21a5d9b](https://github.com/debuglebowski/slayzone/commit/f21a5d9b))
- **worktrees:** Split PullRequestTab ([7042ff7a](https://github.com/debuglebowski/slayzone/commit/7042ff7a))
- **projects:** Split ProjectIntegrationSetupWizard into steps + state hook ([263daba6](https://github.com/debuglebowski/slayzone/commit/263daba6))
- **file-editor:** Split EditorFileTree into hooks + renders + utils ([84c5e0c3](https://github.com/debuglebowski/slayzone/commit/84c5e0c3))
- **worktrees:** Split GitDiffPanel into hooks ([e2ac02b9](https://github.com/debuglebowski/slayzone/commit/e2ac02b9))
- **task-browser:** Split BrowserPanel god-component into hooks + sub-components ([d4d5d63c](https://github.com/debuglebowski/slayzone/commit/d4d5d63c))
- **settings:** Split PanelsSettingsTab ([d1883e3a](https://github.com/debuglebowski/slayzone/commit/d1883e3a))
- **sidebar:** Split TreeView into focused sibling files ([51c73751](https://github.com/debuglebowski/slayzone/commit/51c73751))
- **chat:** Split ChatPanel into hooks + presentational parts ([fc6bf642](https://github.com/debuglebowski/slayzone/commit/fc6bf642))
- **task:** Split TaskDetailPage god-component into hooks + sub-components ([38e9bacf](https://github.com/debuglebowski/slayzone/commit/38e9bacf))
- **automations:** Split AutomationDialog into focused siblings ([e0ef7c1b](https://github.com/debuglebowski/slayzone/commit/e0ef7c1b))
- **terminal:** Split Terminal.tsx into focused sibling modules ([f361a673](https://github.com/debuglebowski/slayzone/commit/f361a673))
- **ai-config:** Split ContextItemEditor into hook + subcomponents ([2739d7c7](https://github.com/debuglebowski/slayzone/commit/2739d7c7))
- **worktrees:** Split DiffView into focused sibling modules ([a8efc3b1](https://github.com/debuglebowski/slayzone/commit/a8efc3b1))
- **file-editor:** Split FileEditorView into hooks + panes + utils ([b5c9b749](https://github.com/debuglebowski/slayzone/commit/b5c9b749))
- **worktrees:** Split CommitGraph into layout/colors/svg/row modules ([5b91afcf](https://github.com/debuglebowski/slayzone/commit/5b91afcf))
- **worktrees:** Split UnifiedGitPanel into focused siblings ([4ba7deb9](https://github.com/debuglebowski/slayzone/commit/4ba7deb9))
- **task:** Split TaskMetadataSidebar into card files ([03f51612](https://github.com/debuglebowski/slayzone/commit/03f51612))
- **ai-config:** Split McpFlatSection into hooks + dialog components ([7a69fdf4](https://github.com/debuglebowski/slayzone/commit/7a69fdf4))
- **task-artifacts:** Split ArtifactsPanel into hooks + components ([05cbd54b](https://github.com/debuglebowski/slayzone/commit/05cbd54b))
- **tasks:** Split KanbanListView into focused sibling files ([4ef1f8e0](https://github.com/debuglebowski/slayzone/commit/4ef1f8e0))
- **ai-config:** Split ItemSection into hook + detail + sibling files ([b2f8831a](https://github.com/debuglebowski/slayzone/commit/b2f8831a))
- **task:** Split ProcessesPanel into focused siblings ([1bdf9ecd](https://github.com/debuglebowski/slayzone/commit/1bdf9ecd))
- **leaderboard:** Split LeaderboardPage into hooks + sub-components ([cbcc4775](https://github.com/debuglebowski/slayzone/commit/cbcc4775))
- **sidebar:** Split SidebarFooterIcons into focused siblings ([239649fb](https://github.com/debuglebowski/slayzone/commit/239649fb))
- **ai-config:** Split ProjectContextTree ([0ef2e438](https://github.com/debuglebowski/slayzone/commit/0ef2e438))
- **worktrees:** Split WorktreesTab into focused siblings ([f8176fd4](https://github.com/debuglebowski/slayzone/commit/f8176fd4))
- **app:** Split App.tsx into focused siblings ([3091d02c](https://github.com/debuglebowski/slayzone/commit/3091d02c))
- **onboarding:** Split OnboardingDialog into per-step siblings ([6dc5a573](https://github.com/debuglebowski/slayzone/commit/6dc5a573))
- **worktrees:** Split BranchesTab into focused siblings ([bf3b6303](https://github.com/debuglebowski/slayzone/commit/bf3b6303))
- **editor:** Split RichTextEditor into focused siblings ([d474484e](https://github.com/debuglebowski/slayzone/commit/d474484e))
- **search:** Split SearchDialog into focused siblings ([71309571](https://github.com/debuglebowski/slayzone/commit/71309571))
- **ai-config:** Split ContextManagerSettings ([279a3546](https://github.com/debuglebowski/slayzone/commit/279a3546))
- Clear safe react-hooks lint warnings ([c3023714](https://github.com/debuglebowski/slayzone/commit/c3023714))
- **worktrees:** Share composite git ops between IPC + tRPC ([4aaddd21](https://github.com/debuglebowski/slayzone/commit/4aaddd21))
- **transport:** Single-instance app ops + explicit files-op names ([36b0b324](https://github.com/debuglebowski/slayzone/commit/36b0b324))
- **transport:** Finalize IPC→tRPC + REST split (P2 followup) ([242de9bf](https://github.com/debuglebowski/slayzone/commit/242de9bf))
- **domains:** Split Wave A — server/ + electron/ (slice 4) ([e6cd1057](https://github.com/debuglebowski/slayzone/commit/e6cd1057))
- **domains:** Split Wave B1 — server/ + electron/ (slice 4) ([1c5479be](https://github.com/debuglebowski/slayzone/commit/1c5479be))
- **domains:** Split Wave B2 — worktrees server/ + electron/ (slice 4) ([8c1c2566](https://github.com/debuglebowski/slayzone/commit/8c1c2566))
- **domains:** Split Wave B3 — feedback + task-artifacts (slice 4) ([417b7cac](https://github.com/debuglebowski/slayzone/commit/417b7cac))
- **domains:** Split Wave C2 — task server/ + electron/ (slice 4) ([f67a0cbc](https://github.com/debuglebowski/slayzone/commit/f67a0cbc))
- **domains:** Split Wave C3 — terminal server/ + electron/ (slice 4) ([d02857ac](https://github.com/debuglebowski/slayzone/commit/d02857ac))
- **domains:** Split Wave C1 — integrations server/ + electron/ (slice 4) ([92f777db](https://github.com/debuglebowski/slayzone/commit/92f777db))
- **domains:** Split final pass — file-editor + settings (slice 4) ([1c65da39](https://github.com/debuglebowski/slayzone/commit/1c65da39))
- **transport:** Renderer cutover infra — tanstack-react-query + e2e vanilla client + tRPC dataRoot ([34f40031](https://github.com/debuglebowski/slayzone/commit/34f40031))
- **tags:** Convert CreateTagDialog to tRPC hooks ([97447fe1](https://github.com/debuglebowski/slayzone/commit/97447fe1))
- **agent-turns:** Convert useAgentTurns to tRPC query + subscription ([4e948ee7](https://github.com/debuglebowski/slayzone/commit/4e948ee7))
- **usage-analytics:** Convert useUsageAnalytics to tRPC ([2fed684f](https://github.com/debuglebowski/slayzone/commit/2fed684f))
- **automations:** Convert AutomationsPanel/Card/Dialog to tRPC ([ad110d6e](https://github.com/debuglebowski/slayzone/commit/ad110d6e))
- **test-panel:** Convert TestsTab/TestPanel to tRPC ([24637a80](https://github.com/debuglebowski/slayzone/commit/24637a80))
- **task-artifacts:** Convert artifacts client to tRPC ([3089747f](https://github.com/debuglebowski/slayzone/commit/3089747f))
- **file-editor:** Convert editor + file-tree client to tRPC ([c32bc599](https://github.com/debuglebowski/slayzone/commit/c32bc599))
- **settings:** Convert settings/theme/tabs client to tRPC ([5472f52c](https://github.com/debuglebowski/slayzone/commit/5472f52c))
- **projects:** Convert projects client to tRPC ([338a84ec](https://github.com/debuglebowski/slayzone/commit/338a84ec))
- **task-browser:** Convert browser panel client to tRPC ([e04dd670](https://github.com/debuglebowski/slayzone/commit/e04dd670))
- **worktrees:** Convert git/worktree/PR client to tRPC ([80d7595e](https://github.com/debuglebowski/slayzone/commit/80d7595e))
- **ai-config:** Convert ai-config client to tRPC ([45bd8853](https://github.com/debuglebowski/slayzone/commit/45bd8853))
- **task-terminals:** Convert chat/terminal client to tRPC ([42298c9d](https://github.com/debuglebowski/slayzone/commit/42298c9d))
- **terminal:** Convert terminal/PTY client to tRPC ([0a282703](https://github.com/debuglebowski/slayzone/commit/0a282703))
- **task:** Convert task-detail client to tRPC ([8ae54be6](https://github.com/debuglebowski/slayzone/commit/8ae54be6))
- **tasks:** Convert board data spine to tRPC, preserve refreshData ([0f5e9840](https://github.com/debuglebowski/slayzone/commit/0f5e9840))
- **telemetry,onboarding:** Convert clients to tRPC ([daf1cb60](https://github.com/debuglebowski/slayzone/commit/daf1cb60))
- **app:** Convert renderer shell/components to tRPC ([be2297c0](https://github.com/debuglebowski/slayzone/commit/be2297c0))
- **client:** Migrate persist writes off window.api to tRPC (P19 slice 5) ([17514b58](https://github.com/debuglebowski/slayzone/commit/17514b58))

### 📖 Documentation

- **task:** Warn about updateTask funnel's HONORED-by-convention boundary ([c5535292](https://github.com/debuglebowski/slayzone/commit/c5535292))
- **e2e:** Justify browser/77 guarded shortcut handler (P19) ([668efe5e](https://github.com/debuglebowski/slayzone/commit/668efe5e))

### 📦 Build

- **chromium:** Pin toolchain + mock-keychain + export P4 patches 0067-0068 ([0139ab4c](https://github.com/debuglebowski/slayzone/commit/0139ab4c))
- **chromium:** Export patch 0069 — extension-capable inline tabs (Option B s1) ([a3dd9fa2](https://github.com/debuglebowski/slayzone/commit/a3dd9fa2))

### 🏡 Chore

- **nix:** Update sources to 0.34.0 ([d15b8c04](https://github.com/debuglebowski/slayzone/commit/d15b8c04))
- Add chromium dev scripts, rename host pkg -> @slayzone/chromium-shell ([592ca6cc](https://github.com/debuglebowski/slayzone/commit/592ca6cc))
- **chromium:** Export cap-shell fork commits as patches 0051-0066 ([48042b02](https://github.com/debuglebowski/slayzone/commit/48042b02))

### ✅ Tests

- **e2e:** Seed helpers use vanilla tRPC client (P19 fixtures) ([64faab4e](https://github.com/debuglebowski/slayzone/commit/64faab4e))
- **e2e:** Swap per-spec window.api calls to vanilla tRPC client (P19) ([01fb9035](https://github.com/debuglebowski/slayzone/commit/01fb9035))
- **e2e:** Drive close-active-task via real menu item (P19) ([a4f82a8c](https://github.com/debuglebowski/slayzone/commit/a4f82a8c))
- **task:** Port 4 client tests off window.api to tRPC mocks ([a5838f17](https://github.com/debuglebowski/slayzone/commit/a5838f17))
- **e2e:** Browser/77 drives shortcuts via tRPC source, not dropped IPC (P19) ([7532dd02](https://github.com/debuglebowski/slayzone/commit/7532dd02))
- **e2e:** Core/66 temp-delete closes via real menu item, not dead IPC (P19) ([1ce72532](https://github.com/debuglebowski/slayzone/commit/1ce72532))

### ❤️ Contributors

- Debuglebowski

## v0.34.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.33.1...v0.34.0)

### 🚀 Enhancements

- **transport:** File-editor router (P11) ([79897803](https://github.com/debuglebowski/slayzone/commit/79897803))
- **terminal:** Gate auto-start to regular tasks only ([c84f2784](https://github.com/debuglebowski/slayzone/commit/c84f2784))
- **tasks:** Standard kanban multi-select gestures ([eb45766d](https://github.com/debuglebowski/slayzone/commit/eb45766d))
- **transport:** Projects router (P3) ([648160e8](https://github.com/debuglebowski/slayzone/commit/648160e8))
- **transport:** Task-terminals router (P8) ([d8413b6a](https://github.com/debuglebowski/slayzone/commit/d8413b6a))
- **transport:** Integrations router (P16) ([6e36d5bf](https://github.com/debuglebowski/slayzone/commit/6e36d5bf))
- **transport:** Settings + theme router (P12) ([143ab7bc](https://github.com/debuglebowski/slayzone/commit/143ab7bc))
- **terminal:** Log xterm focus-steal diagnostic event ([9632b38f](https://github.com/debuglebowski/slayzone/commit/9632b38f))
- **tree-view:** Per-row select borders + esc clears ([6dfb8913](https://github.com/debuglebowski/slayzone/commit/6dfb8913))
- **transport:** Task router (P13 — mega; ~50 procedures) ([7f4250e1](https://github.com/debuglebowski/slayzone/commit/7f4250e1))
- **terminal:** Pre-warm agent shell per project ([1e962315](https://github.com/debuglebowski/slayzone/commit/1e962315))

### 🩹 Fixes

- **tasks:** Align bulk context menu header to grid ([d4d5015d](https://github.com/debuglebowski/slayzone/commit/d4d5015d))
- **tree-view:** Pause icon wins over unread in row blob ([c553f387](https://github.com/debuglebowski/slayzone/commit/c553f387))
- **terminal:** Always auto-start temp task agents ([8211d3b7](https://github.com/debuglebowski/slayzone/commit/8211d3b7))
- **task:** Converge artifact dir to host dataRoot (single source) ([97c320c2](https://github.com/debuglebowski/slayzone/commit/97c320c2))
- **terminal:** Don't freeze on mid-session "Session not found" echo ([1ee5aad3](https://github.com/debuglebowski/slayzone/commit/1ee5aad3))
- **terminal:** Heal phantom conv-ids; stop false "session expired" ([70649036](https://github.com/debuglebowski/slayzone/commit/70649036))
- **terminal:** Show loading overlay while reopening a hibernated session ([6f983774](https://github.com/debuglebowski/slayzone/commit/6f983774))

### 💅 Refactors

- **settings:** Narrow theme tRPC import + single nativeTheme listener ([e5804d70](https://github.com/debuglebowski/slayzone/commit/e5804d70))
- **db:** Strongly type namedTxn via TxnRegistry declaration-merging ([9f122406](https://github.com/debuglebowski/slayzone/commit/9f122406))

### ✅ Tests

- Make unit runner strict; fix 6 CLI suites ([eb36745e](https://github.com/debuglebowski/slayzone/commit/eb36745e))
- **transport:** Task/template/artifacts router contract tests + unbreak runner ([3a6ee39a](https://github.com/debuglebowski/slayzone/commit/3a6ee39a))
- **transport:** Pin missing-id contract for task/template/artifacts routers ([93b380e7](https://github.com/debuglebowski/slayzone/commit/93b380e7))
- **transport:** Assert NOT_FOUND code (not just "threw") in task router ([7aab2f9e](https://github.com/debuglebowski/slayzone/commit/7aab2f9e))

### ❤️ Contributors

- Debuglebowski

## v0.33.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.33.0...v0.33.1)

### 🚀 Enhancements

- **integrations:** Promote Jira out of Labs ([618cd0cb](https://github.com/debuglebowski/slayzone/commit/618cd0cb))

### 🩹 Fixes

- **terminal:** Stop status-revive from clobbering live AI conversations ([cfdb25cd](https://github.com/debuglebowski/slayzone/commit/cfdb25cd))

### 💅 Refactors

- Drop redundant manual memoization so React Compiler optimizes ([c382a798](https://github.com/debuglebowski/slayzone/commit/c382a798))

### 🏡 Chore

- **nix:** Update sources to 0.33.0 ([fcd9cbd7](https://github.com/debuglebowski/slayzone/commit/fcd9cbd7))

### ❤️ Contributors

- Debuglebowski

## v0.33.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.32.3...v0.33.0)

### 🚀 Enhancements

- **transport:** Tags router (P2 — pilot) ([609bc0a2](https://github.com/debuglebowski/slayzone/commit/609bc0a2))
- **integrations:** Auto-disable connections on 401/403 + reconnect UI ([84481f41](https://github.com/debuglebowski/slayzone/commit/84481f41))
- **terminal:** Scramble detector + auto-downgrade + telemetry ([d9a57799](https://github.com/debuglebowski/slayzone/commit/d9a57799))
- **hooks:** Persist claude-code session id on SessionStart ([46d3e7be](https://github.com/debuglebowski/slayzone/commit/46d3e7be))
- **terminal:** Auto-hibernate idle agent terminals (opt-in) ([e48330fe](https://github.com/debuglebowski/slayzone/commit/e48330fe))
- **terminal:** Pause icon + "Paused" label for hibernated agents ([61379d3f](https://github.com/debuglebowski/slayzone/commit/61379d3f))
- **ui:** UseVisibleInterval hook + eslint guard ([edf9f882](https://github.com/debuglebowski/slayzone/commit/edf9f882))
- **terminal:** Add reactive terminal-state store ([ef1f6761](https://github.com/debuglebowski/slayzone/commit/ef1f6761))
- **terminal:** Shrink progress dot to 10px in tabs + kanban ([8771a0af](https://github.com/debuglebowski/slayzone/commit/8771a0af))
- **browser:** Keep WCV painting on hidden task tabs ([c8da942b](https://github.com/debuglebowski/slayzone/commit/c8da942b))
- **db:** Move better-sqlite3 to worker thread, async SlayzoneDb ([85fc667d](https://github.com/debuglebowski/slayzone/commit/85fc667d))
- **boot:** Prewarm task-detail + panel chunks on idle ([546bf8d4](https://github.com/debuglebowski/slayzone/commit/546bf8d4))
- **transport:** Agent-turns router (P6 — first streaming subscription) ([63ca2c5a](https://github.com/debuglebowski/slayzone/commit/63ca2c5a))
- **task:** Add Blocked/Blocked-by/Snooze to status-icon menu ([c5b3707a](https://github.com/debuglebowski/slayzone/commit/c5b3707a))
- **file-editor:** Render PDFs inline via slz-file:// iframe ([36f0f411](https://github.com/debuglebowski/slayzone/commit/36f0f411))
- **transport:** History router (P5) ([72e8f1c3](https://github.com/debuglebowski/slayzone/commit/72e8f1c3))
- **transport:** Diagnostics router (P4) ([3c2d1854](https://github.com/debuglebowski/slayzone/commit/3c2d1854))
- **transport:** Usage-analytics router (P9) ([4d5de6d5](https://github.com/debuglebowski/slayzone/commit/4d5de6d5))
- **transport:** Automations router (P7) ([cc5d6ef7](https://github.com/debuglebowski/slayzone/commit/cc5d6ef7))
- **panels:** Figma-style per-panel layout (units + min/max + anchor) ([469be4c2](https://github.com/debuglebowski/slayzone/commit/469be4c2))
- **panels:** Unit-aware min/max bounds + harden config load ([6ab4d638](https://github.com/debuglebowski/slayzone/commit/6ab4d638))
- **transport:** Test-panel router (P10) ([edd1b72f](https://github.com/debuglebowski/slayzone/commit/edd1b72f))
- **transport:** Chat router (P18 — 26 chat + 4 queue handlers + 4 streaming subs) ([2b475bb1](https://github.com/debuglebowski/slayzone/commit/2b475bb1))
- **projects:** Project groups backend ([7186a02f](https://github.com/debuglebowski/slayzone/commit/7186a02f))
- **sidebar:** Project group folders UI ([2bcdd063](https://github.com/debuglebowski/slayzone/commit/2bcdd063))

### 🔥 Performance

- **renderer:** Strip dev sourcemaps to cut V8 overhead ([d1a654cf](https://github.com/debuglebowski/slayzone/commit/d1a654cf))
- **renderer:** Alias React to prod CJS in dev ([2db28f95](https://github.com/debuglebowski/slayzone/commit/2db28f95))
- **renderer:** Prod React + compiler in dev ([3492cf0a](https://github.com/debuglebowski/slayzone/commit/3492cf0a))
- **renderer:** Prod React + compiler in dev ([2a3ba31f](https://github.com/debuglebowski/slayzone/commit/2a3ba31f))
- **renderer:** Defer tab content under load ([bc0b6a86](https://github.com/debuglebowski/slayzone/commit/bc0b6a86))
- **main:** Enable GPU raster + zero-copy + OOP canvas ([8156f9c2](https://github.com/debuglebowski/slayzone/commit/8156f9c2))
- **renderer:** Wrap non-terminal panels in React 19 Activity ([47077cda](https://github.com/debuglebowski/slayzone/commit/47077cda))
- **terminal:** Adaptive paint cadence — 20fps on slow-drip ([39199da8](https://github.com/debuglebowski/slayzone/commit/39199da8))
- **bundle:** Lazy-load heavy panels + strip framer from startup ([bc9542cf](https://github.com/debuglebowski/slayzone/commit/bc9542cf))
- Raise cadence on 3 gated intervals ([33512a5c](https://github.com/debuglebowski/slayzone/commit/33512a5c))

### 🩹 Fixes

- **worktrees:** No nest src/src when tracked dir has ignored children ([164072e5](https://github.com/debuglebowski/slayzone/commit/164072e5))
- **git-diff:** Always show tree + auto-select in non-flow mode ([b97e5489](https://github.com/debuglebowski/slayzone/commit/b97e5489))
- **terminal:** Skip replay overlay when no missed chunks on tab switch ([225f9893](https://github.com/debuglebowski/slayzone/commit/225f9893))
- **integrations:** Scope auth-failure banner to mapped projects only ([13d03433](https://github.com/debuglebowski/slayzone/commit/13d03433))
- **layout:** Restore flex-row for side panels broken by auth banner ([3c8c6b16](https://github.com/debuglebowski/slayzone/commit/3c8c6b16))
- **terminal:** Preserve state subscribers across PTY respawn ([2f466f0e](https://github.com/debuglebowski/slayzone/commit/2f466f0e))
- **dev:** Single prod-React mechanism — kill dual-React useMemo crash ([b35ff31f](https://github.com/debuglebowski/slayzone/commit/b35ff31f))
- **terminal:** Hook-driven agents skip optimistic input-flip ([4655366d](https://github.com/debuglebowski/slayzone/commit/4655366d))
- **terminal:** Friendly "session expired" overlay for stale resume ([#90](https://github.com/debuglebowski/slayzone/pull/90))
- **terminal:** Clear running dot on interrupt ([4ed50eee](https://github.com/debuglebowski/slayzone/commit/4ed50eee))
- **terminal:** Self-heal stuck status dot via reconcile ([fb17d00e](https://github.com/debuglebowski/slayzone/commit/fb17d00e))
- **terminal:** Stop flagging replayed Error: lines on resume ([c7bd4c28](https://github.com/debuglebowski/slayzone/commit/c7bd4c28))
- **task-artifacts:** Declare react peer + @types/react dev ([7994a0ea](https://github.com/debuglebowski/slayzone/commit/7994a0ea))
- **platform:** Make CLI-install path + migration test Windows-portable ([e7754008](https://github.com/debuglebowski/slayzone/commit/e7754008))
- **window-controls:** Nudge project-view traffic-light pos to x:9 y:15 ([addee615](https://github.com/debuglebowski/slayzone/commit/addee615))
- **window-controls:** Nudge tree-view traffic-light + header down ([c2cf369a](https://github.com/debuglebowski/slayzone/commit/c2cf369a))
- **settings:** Share one SettingsService per DB ([b308e392](https://github.com/debuglebowski/slayzone/commit/b308e392))
- **bundle:** Register task-artifacts in tailwind @source ([fa907ab3](https://github.com/debuglebowski/slayzone/commit/fa907ab3))
- **editor:** Focus editor when opening file ([b395442b](https://github.com/debuglebowski/slayzone/commit/b395442b))
- **task:** Water-fill settings cards so long descriptions don't overflow ([3943e082](https://github.com/debuglebowski/slayzone/commit/3943e082))
- **panels:** Per-task weight-based panel sizing ([46d9fe8b](https://github.com/debuglebowski/slayzone/commit/46d9fe8b))
- **agent-hook:** Drive 'running' on blocking-tool PostToolUse ([b2f3f642](https://github.com/debuglebowski/slayzone/commit/b2f3f642))
- **terminal:** Heal hibernated dot across windows ([7f95e36f](https://github.com/debuglebowski/slayzone/commit/7f95e36f))
- **worktrees:** Diff tree toggle active when tree open ([b9f2a67f](https://github.com/debuglebowski/slayzone/commit/b9f2a67f))
- **panels:** Focused-panel glow no longer clipped ([5d76291b](https://github.com/debuglebowski/slayzone/commit/5d76291b))
- **sidebar:** Rail drag insertion line reaches list top/bottom ([1b2c59a8](https://github.com/debuglebowski/slayzone/commit/1b2c59a8))
- **tabs:** Kill transitions on hidden tabs so buttons stop lingering ([d947bdc1](https://github.com/debuglebowski/slayzone/commit/d947bdc1))

### 💅 Refactors

- **terminal:** Drop debug downgrade toast, add renderer-ok telemetry ([4a33f0b5](https://github.com/debuglebowski/slayzone/commit/4a33f0b5))
- Gate renderer setInterval timers by visibility ([72beab94](https://github.com/debuglebowski/slayzone/commit/72beab94))
- **terminal:** Read per-component dots from the store ([f2306d9e](https://github.com/debuglebowski/slayzone/commit/f2306d9e))
- **terminal:** Push tree-view dot down to the store ([45aeda59](https://github.com/debuglebowski/slayzone/commit/45aeda59))
- **terminal:** Delete the shadow terminalStates map ([f9c68cdc](https://github.com/debuglebowski/slayzone/commit/f9c68cdc))
- **terminal:** Gut PtyContext state layer; store is sole truth ([c486c58d](https://github.com/debuglebowski/slayzone/commit/c486c58d))
- **sidebar:** Unify project drop-mode into one tested resolveDropMode ([d4f8aada](https://github.com/debuglebowski/slayzone/commit/d4f8aada))

### 📖 Documentation

- **skills:** Use --dev flag for dogfooding; drop CCS-profile note ([c5811aa8](https://github.com/debuglebowski/slayzone/commit/c5811aa8))

### 🏡 Chore

- **nix:** Update sources to 0.32.3 ([9b9bcb73](https://github.com/debuglebowski/slayzone/commit/9b9bcb73))

### ✅ Tests

- **git-diff:** Worktree scenarios for diff panel ([4d207fb7](https://github.com/debuglebowski/slayzone/commit/4d207fb7))
- **ui:** Unit tests for useVisibleInterval + useDocumentVisibility ([530ec9c1](https://github.com/debuglebowski/slayzone/commit/530ec9c1))
- **transport:** Agent-turns onChanged subscription ([fa28aa77](https://github.com/debuglebowski/slayzone/commit/fa28aa77))
- **agent-turns:** Fix async-DB rot + strict-gate the suite ([529112cb](https://github.com/debuglebowski/slayzone/commit/529112cb))
- **e2e:** Fix panel/codex/browser/git specs ([7a6c5f3f](https://github.com/debuglebowski/slayzone/commit/7a6c5f3f))
- **terminal:** Drop stale scramble-downgrade spec ([a9c4be08](https://github.com/debuglebowski/slayzone/commit/a9c4be08))
- **automations:** Restore handler+engine coverage on async-DB harness ([56713051](https://github.com/debuglebowski/slayzone/commit/56713051))

### 🎨 Styles

- **sidebar:** Bump tree-view active row bg contrast ([8dd36098](https://github.com/debuglebowski/slayzone/commit/8dd36098))

### ❤️ Contributors

- Debuglebowski

## v0.32.3

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.32.2...v0.32.3)

### 🩹 Fixes

- **terminal:** Close remaining WebGL atlas scramble vectors ([552bb3b8](https://github.com/debuglebowski/slayzone/commit/552bb3b8))

### ❤️ Contributors

- Debuglebowski

## v0.32.2

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.32.1...v0.32.2)

### 🩹 Fixes

- **terminal:** Correct WebGL atlas after every post-startup fit ([1c83c987](https://github.com/debuglebowski/slayzone/commit/1c83c987))

### 🏡 Chore

- **nix:** Update sources to 0.32.1 ([8cffd084](https://github.com/debuglebowski/slayzone/commit/8cffd084))
- **terminal:** Instrument WebGL atlas geometry to trace scramble ([45a8c880](https://github.com/debuglebowski/slayzone/commit/45a8c880))
- **terminal:** Quiet per-event diag logging ([f90fb2de](https://github.com/debuglebowski/slayzone/commit/f90fb2de))

### ❤️ Contributors

- Debuglebowski

## v0.32.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.32.0...v0.32.1)

### 🚀 Enhancements

- **server:** Add @slayzone/server side-car shell (slice 2.5) ([e99ba8fa](https://github.com/debuglebowski/slayzone/commit/e99ba8fa))
- **ui:** Resize tree-view terminal status indicator ([f632f3ba](https://github.com/debuglebowski/slayzone/commit/f632f3ba))
- **terminal:** Add Codex Chat collaboration and Fast Mode controls ([273bbe5e](https://github.com/debuglebowski/slayzone/commit/273bbe5e))
- **server:** Add side-car status panel to Diagnostics settings ([8e405846](https://github.com/debuglebowski/slayzone/commit/8e405846))

### 🩹 Fixes

- **terminal:** Make shutdown deterministic ([adda9f05](https://github.com/debuglebowski/slayzone/commit/adda9f05))
- **terminal:** Stop treating turn-init as a turn-open signal ([21206f24](https://github.com/debuglebowski/slayzone/commit/21206f24))
- **app:** Emit renderer CSP at runtime so it allows the tRPC WS port ([f25e4631](https://github.com/debuglebowski/slayzone/commit/f25e4631))
- **terminal:** Restore cold-start atlas correction ([76589422](https://github.com/debuglebowski/slayzone/commit/76589422))
- **build:** Sync pnpm-lock with @slayzone/server dep ([8de34192](https://github.com/debuglebowski/slayzone/commit/8de34192))
- **terminal:** Re-correct WebGL atlas across the startup window ([97e07867](https://github.com/debuglebowski/slayzone/commit/97e07867))
- **csp:** Relax dev script-src so Vite Fast Refresh preamble loads ([76784124](https://github.com/debuglebowski/slayzone/commit/76784124))
- **sidebar:** Restore tree window dragging ([6858f046](https://github.com/debuglebowski/slayzone/commit/6858f046))
- **sidebar:** Align tree window buttons ([68870bfb](https://github.com/debuglebowski/slayzone/commit/68870bfb))

### 🏡 Chore

- **nix:** Update sources to 0.32.0 ([fdb7ec29](https://github.com/debuglebowski/slayzone/commit/fdb7ec29))

### ✅ Tests

- **server:** Add side-car supervisor crash-recovery test (slice 2.5.1) ([e05a01eb](https://github.com/debuglebowski/slayzone/commit/e05a01eb))

### ❤️ Contributors

- Debuglebowski

## v0.32.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.31.0...v0.32.0)

### 🚀 Enhancements

- **projects:** Add delete-project danger zone in settings ([9a3f89e3](https://github.com/debuglebowski/slayzone/commit/9a3f89e3))
- **ui:** Drag-reorder panel toggle buttons ([d704adac](https://github.com/debuglebowski/slayzone/commit/d704adac))
- **terminal:** Add Antigravity (agy) provider support ([4b9c5bc3](https://github.com/debuglebowski/slayzone/commit/4b9c5bc3))
- **tasks:** Add Mark as unread to context menu ([cd171762](https://github.com/debuglebowski/slayzone/commit/cd171762))
- **terminal:** Add Codex Chat mode ([cb24c675](https://github.com/debuglebowski/slayzone/commit/cb24c675))
- **terminal:** Codex logo for codex-chat tabs ([b52ed696](https://github.com/debuglebowski/slayzone/commit/b52ed696))
- **terminal:** Liveness watchdog for chat sessions ([8092997d](https://github.com/debuglebowski/slayzone/commit/8092997d))

### 🔥 Performance

- **build:** Use SWC React transform in dev ([66e32bb7](https://github.com/debuglebowski/slayzone/commit/66e32bb7))

### 🩹 Fixes

- **task:** Settings cards expand + full-height fill ([73ef40be](https://github.com/debuglebowski/slayzone/commit/73ef40be))
- **tasks:** Persist title in tree-view rename ([a6e6db93](https://github.com/debuglebowski/slayzone/commit/a6e6db93))
- **agent-hooks:** Windows hook paths + cross-platform slay init ([2466d3d4](https://github.com/debuglebowski/slayzone/commit/2466d3d4))
- **agent-hooks:** Replace Codex bash wrapper with native hooks.json ([b462b376](https://github.com/debuglebowski/slayzone/commit/b462b376))
- **ui:** Align spinner + progress ring in TerminalProgressDot ([589388ba](https://github.com/debuglebowski/slayzone/commit/589388ba))
- **ui:** Layer hover-revealed sidebar above browser panel ([cde5d56c](https://github.com/debuglebowski/slayzone/commit/cde5d56c))
- **terminal:** Load WebglAddon after open() to fix scrambled glyphs ([c0967e0e](https://github.com/debuglebowski/slayzone/commit/c0967e0e))
- **terminal:** Remove silence-timer status reset for hook-driven agents ([fa2984cb](https://github.com/debuglebowski/slayzone/commit/fa2984cb))
- **browser:** Stop "app" prefix accumulating in file:// URLs ([f8594f0c](https://github.com/debuglebowski/slayzone/commit/f8594f0c))
- **task:** Make panel resize move the shared boundary ([38435954](https://github.com/debuglebowski/slayzone/commit/38435954))
- **app:** Flush dev perf.measure buffer to prevent renderer OOM ([a113d0a8](https://github.com/debuglebowski/slayzone/commit/a113d0a8))
- **terminal:** Harden WebGL renderer lifecycle ([46e29096](https://github.com/debuglebowski/slayzone/commit/46e29096))
- **terminal:** Keep color index 4 when stripping SGR underline ([5aa132cb](https://github.com/debuglebowski/slayzone/commit/5aa132cb))
- **terminal:** Tear down Codex session on fatal start error ([589046e9](https://github.com/debuglebowski/slayzone/commit/589046e9))
- **app:** Resize home and side panels via the shared boundary ([0530a182](https://github.com/debuglebowski/slayzone/commit/0530a182))
- **terminal:** Load webfont before opening xterm to fix cold-start glyph scramble ([a7bfffb9](https://github.com/debuglebowski/slayzone/commit/a7bfffb9))

### 💅 Refactors

- **task:** Move task UI state to tasks columns (v140 migration) ([b53478de](https://github.com/debuglebowski/slayzone/commit/b53478de))
- **sidebar:** Move temp task group to bottom, exclude from DnD ([cd42554a](https://github.com/debuglebowski/slayzone/commit/cd42554a))

### 📖 Documentation

- Remove --dev flag from slay CLI instructions ([9deeb3ac](https://github.com/debuglebowski/slayzone/commit/9deeb3ac))

### 🏡 Chore

- **nix:** Update sources to 0.31.0 ([07534943](https://github.com/debuglebowski/slayzone/commit/07534943))
- Gitignore working-notes/performance/*.json ([1e413814](https://github.com/debuglebowski/slayzone/commit/1e413814))
- **terminal:** Pin xterm to 6.1 beta channel ([610e526a](https://github.com/debuglebowski/slayzone/commit/610e526a))

### 🎨 Styles

- **sidebar:** Add bottom padding to tree view project cards ([88f1c2aa](https://github.com/debuglebowski/slayzone/commit/88f1c2aa))

### ❤️ Contributors

- Debuglebowski

## v0.31.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.30.0...v0.31.0)

### 🚀 Enhancements

- **terminal:** Hook-driven codex lifecycle via PATH wrapper ([9cf43863](https://github.com/debuglebowski/slayzone/commit/9cf43863))
- **sidebar:** Pill resize handle ([1222593a](https://github.com/debuglebowski/slayzone/commit/1222593a))
- **platform:** Add paths helpers (ensureDataRoot, server port/host) ([e5365428](https://github.com/debuglebowski/slayzone/commit/e5365428))
- **sidebar/tree:** Group-aware DnD strategy + header drop targets ([31d035b8](https://github.com/debuglebowski/slayzone/commit/31d035b8))
- **task-terminals:** Rename Start to Open in agent start screen ([71fc313e](https://github.com/debuglebowski/slayzone/commit/71fc313e))
- **tree:** Add priority filter + show-all-open toggle w/ shortcut pipeline ([22aac16a](https://github.com/debuglebowski/slayzone/commit/22aac16a))
- **agent-hooks:** Gemini CLI lifecycle hook integration ([939c8b98](https://github.com/debuglebowski/slayzone/commit/939c8b98))
- **transport:** TRPC v11 + WebSocket foundation pkg ([d171414f](https://github.com/debuglebowski/slayzone/commit/d171414f))
- **sidebar:** Collapsible sub-tasks in TreeView ([645a6e25](https://github.com/debuglebowski/slayzone/commit/645a6e25))
- **tree:** Collapse sub-tasks of dragged parent during drag ([84634cae](https://github.com/debuglebowski/slayzone/commit/84634cae))
- **tree:** Show blocked/snoozed toggles + sub-tasks section ([35df784a](https://github.com/debuglebowski/slayzone/commit/35df784a))
- **sidebar:** Hide window buttons when sidebar auto-hidden ([184c09fd](https://github.com/debuglebowski/slayzone/commit/184c09fd))
- **terminal:** Drive claude-code state from hooks, drop regex ([60ec74de](https://github.com/debuglebowski/slayzone/commit/60ec74de))
- **sidebar:** Bulk context menu for multi-selected tree rows ([9e975061](https://github.com/debuglebowski/slayzone/commit/9e975061))
- **pty:** CLI-driven main PTY start (verb + flag + auto-spawn) ([5cee8487](https://github.com/debuglebowski/slayzone/commit/5cee8487))
- **tree-dnd:** Pin/unpin/reorder via drag into/out/within pinned bucket ([f4fff2ae](https://github.com/debuglebowski/slayzone/commit/f4fff2ae))

### 🩹 Fixes

- **e2e:** Provider switcher role + fd-limit matcher ([c1bdd78b](https://github.com/debuglebowski/slayzone/commit/c1bdd78b))
- **e2e:** 12-tags create-second-tag uses API seed ([43044163](https://github.com/debuglebowski/slayzone/commit/43044163))
- **e2e:** 34 ensureGitPanelVisible retry + lazy initGitDir ([369700d1](https://github.com/debuglebowski/slayzone/commit/369700d1))
- **e2e:** 33 lazy-init gitDir in resetRepo ([eb10d1bf](https://github.com/debuglebowski/slayzone/commit/eb10d1bf))
- **e2e:** ActiveModeTrigger prefers active tab's trigger ([fce0a406](https://github.com/debuglebowski/slayzone/commit/fce0a406))
- **e2e:** Strip pty:submit/chat:list/session:* before restore ([f01042d0](https://github.com/debuglebowski/slayzone/commit/f01042d0))
- **e2e:** 33 git-panel scope + perf sanity bound ([1f2fb180](https://github.com/debuglebowski/slayzone/commit/1f2fb180))
- **e2e:** 33 git-init use ensureGitPanelVisible ([cb315964](https://github.com/debuglebowski/slayzone/commit/cb315964))
- **diff:** Keep continuous-flow chip row mounted on clean ([a531606d](https://github.com/debuglebowski/slayzone/commit/a531606d))
- **browser:** Stamp tab.locked locally on auto-lock and toggle ([901fd79a](https://github.com/debuglebowski/slayzone/commit/901fd79a))
- Install ws optional deps (bufferutil, utf-8-validate) ([f77108d3](https://github.com/debuglebowski/slayzone/commit/f77108d3))
- **browser:** Move renderer focus to app api ([5d45dc05](https://github.com/debuglebowski/slayzone/commit/5d45dc05))
- **tree:** Cross-group DnD — headers as items, drop matches pre-slide ([218dd5c1](https://github.com/debuglebowski/slayzone/commit/218dd5c1))
- **editor:** Allow inline HTML (br) inside markdown table cells ([a535edc1](https://github.com/debuglebowski/slayzone/commit/a535edc1))
- **protocol:** Mark slz-file scheme standard to enable Storage APIs ([beba0953](https://github.com/debuglebowski/slayzone/commit/beba0953))
- **tabs:** Stop auto-deleting temp tasks on PTY exit ([1ab5ed66](https://github.com/debuglebowski/slayzone/commit/1ab5ed66))
- **terminal:** Flip claude state to idle on blocking PreToolUse ([06e9a013](https://github.com/debuglebowski/slayzone/commit/06e9a013))
- **tree:** Static group headers + correct cross-group ordering ([cc869900](https://github.com/debuglebowski/slayzone/commit/cc869900))
- **tree:** Resolve merge conflicts, restore flat dnd render ([61066e8d](https://github.com/debuglebowski/slayzone/commit/61066e8d))
- **protocol:** Slz-file uses sentinel 'app' host ([e1268597](https://github.com/debuglebowski/slayzone/commit/e1268597))
- **terminal:** Detect Claude ESC interrupt via output marker ([dcd0ee77](https://github.com/debuglebowski/slayzone/commit/dcd0ee77))
- **tree-dnd:** Make headers valid drop targets, derive landing from arrayMove ([d8bf4bb8](https://github.com/debuglebowski/slayzone/commit/d8bf4bb8))
- **tree-dnd:** Align cross-group row landing with pre-slide arrayMove ([efcb1d16](https://github.com/debuglebowski/slayzone/commit/efcb1d16))

### 💅 Refactors

- **tree:** Flat dnd render + pointer-based drop direction ([d280a553](https://github.com/debuglebowski/slayzone/commit/d280a553))
- **protocol:** Extract slz-file URL helper to @slayzone/platform ([c96cc229](https://github.com/debuglebowski/slayzone/commit/c96cc229))

### 🏡 Chore

- **nix:** Update sources to 0.30.0 ([b8ae3d0c](https://github.com/debuglebowski/slayzone/commit/b8ae3d0c))
- **task:** Raise description cap 5000 → 10000 ([0b9693a2](https://github.com/debuglebowski/slayzone/commit/0b9693a2))
- Ignore .claude/worktrees/ (claude agent isolation dirs) ([fb2bc6f6](https://github.com/debuglebowski/slayzone/commit/fb2bc6f6))
- **perf:** Refresh perf baselines from iter-5 e2e run ([fb95b66c](https://github.com/debuglebowski/slayzone/commit/fb95b66c))
- Add eslint 9 + react plugins ([83618c12](https://github.com/debuglebowski/slayzone/commit/83618c12))
- **perf:** Refresh profiling snapshots ([67c389ec](https://github.com/debuglebowski/slayzone/commit/67c389ec))
- **lint:** Wire eslint into pnpm lint + clear accumulated rot ([a09a7846](https://github.com/debuglebowski/slayzone/commit/a09a7846))
- **lint:** Migrate to biome + slim eslint hybrid ([7f51a949](https://github.com/debuglebowski/slayzone/commit/7f51a949))
- **perf:** Refresh performance notes ([ddbd4984](https://github.com/debuglebowski/slayzone/commit/ddbd4984))

### ✅ Tests

- Add local test-server fixture ([90d32cfc](https://github.com/debuglebowski/slayzone/commit/90d32cfc))
- Redirect external URLs to local test-server ([8bfb0767](https://github.com/debuglebowski/slayzone/commit/8bfb0767))
- Port phase-0 stabilization batch (renderer catch-ups, fixture hardening) ([c01dc06e](https://github.com/debuglebowski/slayzone/commit/c01dc06e))
- Git diff panel — sweep untracked + remove @@ assertion ([1c1ccba5](https://github.com/debuglebowski/slayzone/commit/1c1ccba5))
- Avoid toast match + sandbox-iframe click hardening ([1867036e](https://github.com/debuglebowski/slayzone/commit/1867036e))
- Temp-task mode switch bypasses UI race via direct API ([bf8b0dec](https://github.com/debuglebowski/slayzone/commit/bf8b0dec))
- **33:** Revert Playwright-context fetch — worker teardown timeout ([723ca9db](https://github.com/debuglebowski/slayzone/commit/723ca9db))
- **35:** Panel-toggle Terminal -> Agent + bg-muted -> bg-surface-3 ([49bddab1](https://github.com/debuglebowski/slayzone/commit/49bddab1))
- Fix search-dialog placeholder text (was matching nothing) ([4c8e1049](https://github.com/debuglebowski/slayzone/commit/4c8e1049))
- **44:** Drop Files-filter click — filter buttons render only after query ([eea09f93](https://github.com/debuglebowski/slayzone/commit/eea09f93))
- Drop Sync-name tests + web-panel Cmd+J -> Cmd+L ([5d0ba505](https://github.com/debuglebowski/slayzone/commit/5d0ba505))
- Quarantine 61-web-panel-handoff-routing ([14356f7b](https://github.com/debuglebowski/slayzone/commit/14356f7b))
- Quarantine web-panel webview e2e (61 + 71) ([a46473f4](https://github.com/debuglebowski/slayzone/commit/a46473f4))
- Skip 77 glow-on-WCV-focus ([08539f55](https://github.com/debuglebowski/slayzone/commit/08539f55))
- Fix 87 lock-toggle absent + skip 4 deeper tests ([23b51347](https://github.com/debuglebowski/slayzone/commit/23b51347))
- Fix 09 settings — Default mode → Default agent provider ([b948ca65](https://github.com/debuglebowski/slayzone/commit/b948ca65))
- Fix 14 columns tab testid rename ([c79fd892](https://github.com/debuglebowski/slayzone/commit/c79fd892))
- Fix 44 quick open empty text ([1adb4485](https://github.com/debuglebowski/slayzone/commit/1adb4485))
- Skip 3 UI tests in 95 task-progress ([05da1638](https://github.com/debuglebowski/slayzone/commit/05da1638))
- Skip 32 chip row mount-across-clean ([238d21c0](https://github.com/debuglebowski/slayzone/commit/238d21c0))
- Fix 38 worktree path template subdir ([0ebca3d3](https://github.com/debuglebowski/slayzone/commit/0ebca3d3))
- Skip 7 web-panel tests with selector/structure drift ([269e374f](https://github.com/debuglebowski/slayzone/commit/269e374f))
- Quarantine 49 opencode CLI ([f6c1a7b6](https://github.com/debuglebowski/slayzone/commit/f6c1a7b6))
- Fix 60 strip task-context env + skip delete ([8ccc333a](https://github.com/debuglebowski/slayzone/commit/8ccc333a))
- Quarantine 93 resume-command opts ([0e9c69e7](https://github.com/debuglebowski/slayzone/commit/0e9c69e7))
- Quarantine 94 session-invalidation ([5796782e](https://github.com/debuglebowski/slayzone/commit/5796782e))
- Quarantine 22 codex/claude-code mode switches ([553374b1](https://github.com/debuglebowski/slayzone/commit/553374b1))
- Quarantine 27 codex resume (PTY autospawn flaky) ([fe229b2c](https://github.com/debuglebowski/slayzone/commit/fe229b2c))
- 28 swallow restorePtyHandlers duplicate error ([f47e0e06](https://github.com/debuglebowski/slayzone/commit/f47e0e06))
- Skip 30 mode-switch teardown (fixture) ([7c5ea0e7](https://github.com/debuglebowski/slayzone/commit/7c5ea0e7))
- Skip 32 pty-revive part B (event timing) ([9e60de35](https://github.com/debuglebowski/slayzone/commit/9e60de35))
- Quarantine 33 force-respawn (CSP blocks renderer fetch) ([aebff53c](https://github.com/debuglebowski/slayzone/commit/aebff53c))
- 37 swallow restorePty + skip mode-transition ([228e87c6](https://github.com/debuglebowski/slayzone/commit/228e87c6))
- Skip 42 Cmd+K tab (shortcut remapped to search) ([a64cc75a](https://github.com/debuglebowski/slayzone/commit/a64cc75a))
- Quarantine 55 crash overlay describe + 2 doctor tests ([d0ec05b2](https://github.com/debuglebowski/slayzone/commit/d0ec05b2))
- Skip 55 shell-fallback (PTY race on fast-exit cmd) ([182c83df](https://github.com/debuglebowski/slayzone/commit/182c83df))
- Skip 83 cursor stability (claude PTY auth env) ([b7b10f8f](https://github.com/debuglebowski/slayzone/commit/b7b10f8f))
- Quarantine 83 browser-zoom-sync (bounds regression) ([45a4f456](https://github.com/debuglebowski/slayzone/commit/45a4f456))
- Skip 33 UI merge (Meta+g full-suite race) ([6284c38d](https://github.com/debuglebowski/slayzone/commit/6284c38d))
- Quarantine 33 Git init describe (full-suite panel race) ([f28b0e66](https://github.com/debuglebowski/slayzone/commit/f28b0e66))
- Drop perf-boot upper bound (false-positive in full suite) ([af06465f](https://github.com/debuglebowski/slayzone/commit/af06465f))
- Unskip 42 — exercise tabs.create API instead of remapped hotkey ([929013f3](https://github.com/debuglebowski/slayzone/commit/929013f3))
- Unskip 95 UI progress tests ([58eb8ea9](https://github.com/debuglebowski/slayzone/commit/58eb8ea9))
- Unskip 87 DB sticky test + add disambiguated locators ([c64c9f87](https://github.com/debuglebowski/slayzone/commit/c64c9f87))
- Fixture adds JS contextmenu fallback; 22 stays skipped ([b60ac5a6](https://github.com/debuglebowski/slayzone/commit/b60ac5a6))
- Unskip 77 glow via DOM focusin; re-skip 32 Part B ([ce6a9dcd](https://github.com/debuglebowski/slayzone/commit/ce6a9dcd))
- Unskip 33 404/400 + 55 stays skipped + 33 broadcast/restart re-skip ([ca08339f](https://github.com/debuglebowski/slayzone/commit/ca08339f))
- Unskip 46 predefined externals + enable Figma + terminal row config ([7e52f116](https://github.com/debuglebowski/slayzone/commit/7e52f116))
- Re-skip 61 / 27 (deeper investigation needed) ([9a3dfebd](https://github.com/debuglebowski/slayzone/commit/9a3dfebd))
- 49 keeps describe.skip; switch to DB-set mode (PTY spawn still fails) ([d9155051](https://github.com/debuglebowski/slayzone/commit/d9155051))
- 32 chip row test resilient to dirty index ([2e6ca7bf](https://github.com/debuglebowski/slayzone/commit/2e6ca7bf))
- Unskip 22 mode-persistence; bypass ContextMenu via DB write ([eea3c9e5](https://github.com/debuglebowski/slayzone/commit/eea3c9e5))
- 32 partB stays skipped; add DB-status sanity assertion ([ab37a5c2](https://github.com/debuglebowski/slayzone/commit/ab37a5c2))
- Unskip 55 doctor tests via DB-write mode bypass ([ea4adfea](https://github.com/debuglebowski/slayzone/commit/ea4adfea))
- 22 unskip 4 mode-switch tests via fixture fallback ([8195ebe2](https://github.com/debuglebowski/slayzone/commit/8195ebe2))
- 30 + 37 stay skipped — fallback can't reproduce full handleModeChange ([7df70824](https://github.com/debuglebowski/slayzone/commit/7df70824))
- Unskip 33 Git init describe — passes in isolation now ([0e13e515](https://github.com/debuglebowski/slayzone/commit/0e13e515))
- 22 unskip switch-back-claude (overlay + menu disambiguation) ([85527584](https://github.com/debuglebowski/slayzone/commit/85527584))
- **sidebar:** E2e for tree view context-menu actions ([4b81ef1a](https://github.com/debuglebowski/slayzone/commit/4b81ef1a))
- **tree-dnd:** Lock root order via reorderTasks to kill flake ([84b24cb0](https://github.com/debuglebowski/slayzone/commit/84b24cb0))

### 🎨 Styles

- **editor:** Full-width tables + tighter cell padding ([1aebe332](https://github.com/debuglebowski/slayzone/commit/1aebe332))
- Biome format sweep across repo ([c4fe13e2](https://github.com/debuglebowski/slayzone/commit/c4fe13e2))

### ❤️ Contributors

- Debuglebowski

## v0.30.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.29.2...v0.30.0)

### 🚀 Enhancements

- **sidebar:** Per-status new-task buttons in tree group headers ([98f6a5ab](https://github.com/debuglebowski/slayzone/commit/98f6a5ab))
- **sidebar:** Hide-closed toggle in tree view ([153cba3e](https://github.com/debuglebowski/slayzone/commit/153cba3e))
- **task-terminals:** Provider switcher in main tab + right-click menu ([f46f315e](https://github.com/debuglebowski/slayzone/commit/f46f315e))
- **sidebar:** Rework tree view filters ([fe910a85](https://github.com/debuglebowski/slayzone/commit/fe910a85))
- **sidebar:** Show tree row close button by default ([0400e8f7](https://github.com/debuglebowski/slayzone/commit/0400e8f7))
- **task-terminals:** Lazy PTY w/ Start button ([680872e0](https://github.com/debuglebowski/slayzone/commit/680872e0))
- **cli:** Tasks open --background skips focus + tab activation ([ddb4951b](https://github.com/debuglebowski/slayzone/commit/ddb4951b))
- **sidebar:** "Show all undone sub-tasks" tree toggle ([a3f17ca1](https://github.com/debuglebowski/slayzone/commit/a3f17ca1))
- **terminal-tabs:** Persist was_spawned, auto-restart warm agents on boot ([7cd32f6e](https://github.com/debuglebowski/slayzone/commit/7cd32f6e))
- **chat:** Land pasted images in "Uploads" artifact folder ([4eb283ad](https://github.com/debuglebowski/slayzone/commit/4eb283ad))
- **providers:** Make Claude Chat its own provider ([50c2e114](https://github.com/debuglebowski/slayzone/commit/50c2e114))
- **terminal-starter:** Explainer beneath Start button ([1f327b8c](https://github.com/debuglebowski/slayzone/commit/1f327b8c))
- **terminal-tabs:** Open provider menu on click anywhere on main tab ([bca28872](https://github.com/debuglebowski/slayzone/commit/bca28872))
- **terminal-starter:** Auto-start setting + redesigned idle screen ([70641570](https://github.com/debuglebowski/slayzone/commit/70641570))
- **tree:** Dnd + settings decoupled from kanban ([6510e3c9](https://github.com/debuglebowski/slayzone/commit/6510e3c9))
- **tree:** Add "Group pinned tasks" toggle, move temp toggle to Groups ([1260d624](https://github.com/debuglebowski/slayzone/commit/1260d624))
- **tree:** Sibling-drop dnd + floating preview + flat sortable ([ed23c157](https://github.com/debuglebowski/slayzone/commit/ed23c157))
- **tree:** Inline rename on dblclick + sibling multi-select ([ff8f8c7b](https://github.com/debuglebowski/slayzone/commit/ff8f8c7b))
- **browser:** Agent-lock per-tab w/ CDP input gate + sticky persist ([80d96b6a](https://github.com/debuglebowski/slayzone/commit/80d96b6a))
- **tree:** Multi-drag selection w/ run-border + stacked preview ([dc17dac9](https://github.com/debuglebowski/slayzone/commit/dc17dac9))
- **tree:** GroupBy 'none' + orderBy 'last_interaction' ([d6a6b029](https://github.com/debuglebowski/slayzone/commit/d6a6b029))
- **task:** Celebratory completion screens w/ slay theme + dropdown variants ([28601762](https://github.com/debuglebowski/slayzone/commit/28601762))
- **terminal:** Hook-driven agent lifecycle events ([59728f92](https://github.com/debuglebowski/slayzone/commit/59728f92))
- **settings:** Layout tab + task header alignment + menu mode ([fc01ad76](https://github.com/debuglebowski/slayzone/commit/fc01ad76))
- **task:** Grid layout for completion action buttons ([bf46c4be](https://github.com/debuglebowski/slayzone/commit/bf46c4be))

### 🩹 Fixes

- **task:** Drop isActive guard on CLI browser listeners ([0c2e26cc](https://github.com/debuglebowski/slayzone/commit/0c2e26cc))
- **task-terminals:** Show Turn interrupted when Show tools off ([ae95f83b](https://github.com/debuglebowski/slayzone/commit/ae95f83b))
- **terminal:** Detect claude spinner with CUF-separated bullet+verb ([80391824](https://github.com/debuglebowski/slayzone/commit/80391824))
- **markdown:** Render mermaid SVG inline, not via canvas ([c1d66cb9](https://github.com/debuglebowski/slayzone/commit/c1d66cb9))
- **terminal-tabs:** Symmetric padding on main tab chevron ([666d72c4](https://github.com/debuglebowski/slayzone/commit/666d72c4))
- **dev:** Raise renderer V8 heap to 8GB ([5db70eaf](https://github.com/debuglebowski/slayzone/commit/5db70eaf))
- **terminal:** Load Unicode15 grapheme widths ([f09556e6](https://github.com/debuglebowski/slayzone/commit/f09556e6))

### 💅 Refactors

- **chat:** Position empty state at 30% from top ([0273c1a0](https://github.com/debuglebowski/slayzone/commit/0273c1a0))
- **sidebar:** Regroup tree display settings into Tasks/Task/Filters ([3bb7b87c](https://github.com/debuglebowski/slayzone/commit/3bb7b87c))
- **chat:** Lazy-spawn subprocess on first user message ([a1435834](https://github.com/debuglebowski/slayzone/commit/a1435834))
- **feedback:** Extract IPC handlers to @slayzone/feedback domain pkg ([d080772e](https://github.com/debuglebowski/slayzone/commit/d080772e))
- **settings:** Async SettingsService owns all settings SQL ([5beafbd3](https://github.com/debuglebowski/slayzone/commit/5beafbd3))

### 📖 Documentation

- **skills:** Drop --background from orchestrate, document in tasks ([92e6bb26](https://github.com/debuglebowski/slayzone/commit/92e6bb26))

### 🏡 Chore

- **nix:** Update sources to 0.29.2 ([dfe9fbb6](https://github.com/debuglebowski/slayzone/commit/dfe9fbb6))

### ❤️ Contributors

- Debuglebowski

## v0.29.2

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.29.1...v0.29.2)

### 🚀 Enhancements

- **chat:** AskUserQuestion Cancel interrupts the agent ([df1af873](https://github.com/debuglebowski/slayzone/commit/df1af873))
- **sidebar:** Show update download progress + restart card ([32b214dc](https://github.com/debuglebowski/slayzone/commit/32b214dc))
- **sidebar:** Clarify "Show all" → "Show all projects" ([e624b318](https://github.com/debuglebowski/slayzone/commit/e624b318))
- **task:** Auto-promote temporary task on rename ([17e0e4c5](https://github.com/debuglebowski/slayzone/commit/17e0e4c5))
- **cli:** Expose tab titles + add slay pty rename ([f6e04a37](https://github.com/debuglebowski/slayzone/commit/f6e04a37))
- **chat:** Show msg timestamp on hover ([60a14f4e](https://github.com/debuglebowski/slayzone/commit/60a14f4e))
- **sidebar:** Align tree header w/ tabbar + shrink icons ([1ea7ea18](https://github.com/debuglebowski/slayzone/commit/1ea7ea18))
- **terminal:** Multi-chunk gate for working detection ([8942c3e3](https://github.com/debuglebowski/slayzone/commit/8942c3e3))
- **cli:** Tasks update --worktree-path links worktree to task ([a836f904](https://github.com/debuglebowski/slayzone/commit/a836f904))

### 🩹 Fixes

- **tabs:** Disable drag while renaming tab title ([c75d6425](https://github.com/debuglebowski/slayzone/commit/c75d6425))
- **chat:** Anchor sub-agent completion on Task tool-result ([f15e54f8](https://github.com/debuglebowski/slayzone/commit/f15e54f8))
- **chat:** Gate autocomplete hover until mouse moves ([ddc7c632](https://github.com/debuglebowski/slayzone/commit/ddc7c632))
- **terminal:** Require spinner verb to detect claude working ([94710238](https://github.com/debuglebowski/slayzone/commit/94710238))
- **ipc:** Scope dedup cache per-sender to survive renderer reload ([787f1b5a](https://github.com/debuglebowski/slayzone/commit/787f1b5a))

### 💅 Refactors

- **sidebar:** Drop tree header toggle ([78af73f1](https://github.com/debuglebowski/slayzone/commit/78af73f1))

### 🏡 Chore

- **nix:** Update sources to 0.29.1 ([5b61dd0a](https://github.com/debuglebowski/slayzone/commit/5b61dd0a))

### ❤️ Contributors

- Debuglebowski

## v0.29.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.29.0...v0.29.1)

### 🚀 Enhancements

- **window:** MacOS traffic-light position IPC ([92758730](https://github.com/debuglebowski/slayzone/commit/92758730))
- **ai-config:** Batch stale-skill counts + useStaleSkillCounts hook ([afa654e4](https://github.com/debuglebowski/slayzone/commit/afa654e4))
- **sidebar:** Tree-view top icon row + stale-skill dot ([b7103c7f](https://github.com/debuglebowski/slayzone/commit/b7103c7f))

### 🩹 Fixes

- **diagnostics:** Self-heal + batched writes + fast retention ([cce5ed1c](https://github.com/debuglebowski/slayzone/commit/cce5ed1c))

### ❤️ Contributors

- Debuglebowski

## v0.29.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.28.1...v0.29.0)

### 🚀 Enhancements

- **task-terminals:** Auto-focus chat composer on task open ([436e1fdf](https://github.com/debuglebowski/slayzone/commit/436e1fdf))
- **editor:** Render mermaid in rich text w/ Preview/Raw switch ([6f7a41f2](https://github.com/debuglebowski/slayzone/commit/6f7a41f2))
- **shortcuts:** Add sidebar auto-hide binding, fix period-key matching ([289d0cc0](https://github.com/debuglebowski/slayzone/commit/289d0cc0))
- **markdown:** Canvas-based media viewer for SVG, mermaid, images ([beb5bde3](https://github.com/debuglebowski/slayzone/commit/beb5bde3))
- **chat:** Restart button replaces footer pills on session end ([9ea4a54a](https://github.com/debuglebowski/slayzone/commit/9ea4a54a))
- **sidebar:** Add Slay{logo}Zone wordmark to tree-view header ([cc6fa1ad](https://github.com/debuglebowski/slayzone/commit/cc6fa1ad))
- **sidebar:** Tree opts — show all sub-tasks, cross out done ([d95c22a1](https://github.com/debuglebowski/slayzone/commit/d95c22a1))
- **sidebar:** Worktree pill on tree-view tasks ([a97962bd](https://github.com/debuglebowski/slayzone/commit/a97962bd))
- **skills:** Emoji prefix in slay-auto-title rules ([25c30621](https://github.com/debuglebowski/slayzone/commit/25c30621))
- **sidebar:** Cycle tree tasks via Ctrl+Tab when header hidden ([991db859](https://github.com/debuglebowski/slayzone/commit/991db859))
- **task:** Hide panels for completed tasks, show empty-state w/ status switcher ([ccbe1853](https://github.com/debuglebowski/slayzone/commit/ccbe1853))
- **sidebar:** Regroup tree display settings + tri-mode sub-tasks ([2fe3dcc5](https://github.com/debuglebowski/slayzone/commit/2fe3dcc5))
- **task:** Per-task needs_attention flag for unseen idle agents ([76fccbc1](https://github.com/debuglebowski/slayzone/commit/76fccbc1))
- **updater:** Check for updates on power resume ([2e6ec647](https://github.com/debuglebowski/slayzone/commit/2e6ec647))
- **ui:** UseStablePoll hook — content-hash dedup + exponential backoff ([1e2c27dd](https://github.com/debuglebowski/slayzone/commit/1e2c27dd))
- **sidebar:** Show temporary terminals in tree view ([2869df4f](https://github.com/debuglebowski/slayzone/commit/2869df4f))
- **task:** Subtasks inherit parent worktree ([ae9e280e](https://github.com/debuglebowski/slayzone/commit/ae9e280e))
- **ui:** Spinner in TerminalProgressDot for running, share dot in kanban ([2ad0b678](https://github.com/debuglebowski/slayzone/commit/2ad0b678))
- **sidebar+search:** Tree group-by-status, row close/bg-open, header relocation, search overhaul ([57c33fac](https://github.com/debuglebowski/slayzone/commit/57c33fac))
- **sidebar-tree:** Own group for temporary tasks when grouped ([134f9653](https://github.com/debuglebowski/slayzone/commit/134f9653))
- **sidebar:** Attention pill on tree task rows ([c18273e8](https://github.com/debuglebowski/slayzone/commit/c18273e8))
- **projects:** Add weekday selection to scheduled lock ([9c868c67](https://github.com/debuglebowski/slayzone/commit/9c868c67))
- **task:** Persist dev-URL toast dismissal per task ([5aae49a9](https://github.com/debuglebowski/slayzone/commit/5aae49a9))
- **sidebar:** Compact tree footer + shared active-terminals dialog ([6b9d01bc](https://github.com/debuglebowski/slayzone/commit/6b9d01bc))
- **chat:** Add Cancel button to plan + question prompts ([989d9f63](https://github.com/debuglebowski/slayzone/commit/989d9f63))
- **sidebar:** Projects label + view settings hub ([f1a27947](https://github.com/debuglebowski/slayzone/commit/f1a27947))
- **sidebar:** Expose Show header toggle in tree footer layout menu ([54b8820f](https://github.com/debuglebowski/slayzone/commit/54b8820f))
- **sidebar:** Add Context Manager icon to project header ([e1dd4fc3](https://github.com/debuglebowski/slayzone/commit/e1dd4fc3))
- **terminal:** Persist scrollback to disk + lazy load + Load more ([7e2ad37a](https://github.com/debuglebowski/slayzone/commit/7e2ad37a))
- **chat:** Rank exact name matches first in autocomplete ([6e1bac1e](https://github.com/debuglebowski/slayzone/commit/6e1bac1e))
- **terminal:** Chat/terminal toggle icon left of main tab ([695ed949](https://github.com/debuglebowski/slayzone/commit/695ed949))
- **terminal:** Impl codex detectPrompt + idle flip on approval modal ([74261398](https://github.com/debuglebowski/slayzone/commit/74261398))
- **task-terminals:** Provider logos on agent tabs ([73d75df8](https://github.com/debuglebowski/slayzone/commit/73d75df8))
- **terminal:** Flip idle + gate queue drain on permission-request ([2c2077ef](https://github.com/debuglebowski/slayzone/commit/2c2077ef))

### 🔥 Performance

- **diagnostics:** Skip hot-channel ipc logs + always-run retention ([f700ee54](https://github.com/debuglebowski/slayzone/commit/f700ee54))
- **chat:** Stabilize sendMessage ref to break autocomplete poll loop ([ad01b0dd](https://github.com/debuglebowski/slayzone/commit/ad01b0dd))
- Migrate 9 pollers to useStablePoll + memo CommitGraph ([e6785d75](https://github.com/debuglebowski/slayzone/commit/e6785d75))
- **ipc:** Main-side result dedup for heavy git read handlers ([35fb8c3d](https://github.com/debuglebowski/slayzone/commit/35fb8c3d))

### 🩹 Fixes

- **subtasks:** Unclip drag handle so reorder works ([a4c7f9a3](https://github.com/debuglebowski/slayzone/commit/a4c7f9a3))
- **chat:** Heal orphaned turns so "Writing…" can't stick ([deea4170](https://github.com/debuglebowski/slayzone/commit/deea4170))
- **chat:** Stage events on tentative --resume, drop on failure ([dbb9a01f](https://github.com/debuglebowski/slayzone/commit/dbb9a01f))
- **sidebar:** Auto-close ignores closed-but-mounted dialogs ([56b34adc](https://github.com/debuglebowski/slayzone/commit/56b34adc))
- **ui:** Destructive btn use text-white not undefined token ([7096ebcb](https://github.com/debuglebowski/slayzone/commit/7096ebcb))
- **chat:** Hide typing indicator while AskUserQuestion parks turn ([e3c6e4be](https://github.com/debuglebowski/slayzone/commit/e3c6e4be))
- **terminal:** Claude adapter false-positive working on completion stamp ([321f8c3e](https://github.com/debuglebowski/slayzone/commit/321f8c3e))
- **worktrees:** Exclude relativeDate from poll dedup hash ([81f09f81](https://github.com/debuglebowski/slayzone/commit/81f09f81))
- **ipc-dedup:** HashFn option + stable hash for graph payloads ([e5e962fe](https://github.com/debuglebowski/slayzone/commit/e5e962fe))
- **terminal:** Filter dead PTY/chat from active-session set ([19191369](https://github.com/debuglebowski/slayzone/commit/19191369))
- **chat:** Decouple stick lock from at-bottom indicator ([a7bb4ed4](https://github.com/debuglebowski/slayzone/commit/a7bb4ed4))
- **attention:** Clear flag on * → running ([9e3bd0db](https://github.com/debuglebowski/slayzone/commit/9e3bd0db))
- **chat:** Plan approve footer only on last plan, hide after press ([32e561df](https://github.com/debuglebowski/slayzone/commit/32e561df))
- **updater:** Keep polling after download ([a34b772c](https://github.com/debuglebowski/slayzone/commit/a34b772c))
- **shortcuts:** Resolve `mod` to meta/ctrl so Ctrl+. doesn't fire mod+. bindings ([20fcd650](https://github.com/debuglebowski/slayzone/commit/20fcd650))
- **attention:** Only flag on user-initiated turn end ([5140617e](https://github.com/debuglebowski/slayzone/commit/5140617e))
- **chat:** Replay perm-request side-channel on tab hydrate ([080272e5](https://github.com/debuglebowski/slayzone/commit/080272e5))
- **terminal:** Active idle signal + tighter timeout for claude adapter ([e8212723](https://github.com/debuglebowski/slayzone/commit/e8212723))
- **codex:** Replace removed --full-auto with --sandbox workspace-write ([7cb86859](https://github.com/debuglebowski/slayzone/commit/7cb86859))

### 💅 Refactors

- **file-editor:** Replace markdown settings banner with Display popover ([3c63c13a](https://github.com/debuglebowski/slayzone/commit/3c63c13a))
- **chat:** Replace use-stick-to-bottom w/ in-house useFollowBottom ([25a8a17f](https://github.com/debuglebowski/slayzone/commit/25a8a17f))
- **worktrees:** Extract path-template, add {project-folder-name} token ([9b67c760](https://github.com/debuglebowski/slayzone/commit/9b67c760))
- **platform:** Expose ipc-dedup as ./ipc subpath ([b05856b8](https://github.com/debuglebowski/slayzone/commit/b05856b8))
- **terminal:** Adapter-driven idle-clock policy via pure helpers ([38a8ae18](https://github.com/debuglebowski/slayzone/commit/38a8ae18))
- **use-stable-poll:** Refetch-only, drop unused data/isLoading ([19b250f5](https://github.com/debuglebowski/slayzone/commit/19b250f5))
- Rename Agent panel → Global Agent panel ([738a6633](https://github.com/debuglebowski/slayzone/commit/738a6633))
- **terminal:** Drop disk-mirrored scrollback archive ([bd0969b3](https://github.com/debuglebowski/slayzone/commit/bd0969b3))
- **task:** Drop manager_mode + orchestrator sidebar ([c88e3f8e](https://github.com/debuglebowski/slayzone/commit/c88e3f8e))

### 🏡 Chore

- **nix:** Update sources to 0.28.1 ([cd924dcb](https://github.com/debuglebowski/slayzone/commit/cd924dcb))
- **skills:** Always-update auto-title w/ unique emoji prefix ([b8b6d9f0](https://github.com/debuglebowski/slayzone/commit/b8b6d9f0))

### 🎨 Styles

- **md:** Bump markdown paragraph spacing ([307eb8a5](https://github.com/debuglebowski/slayzone/commit/307eb8a5))

### ❤️ Contributors

- Debuglebowski

## v0.28.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.28.0...v0.28.1)

### 🚀 Enhancements

- **sidebar:** Pin tasks in tree view to keep them visible ([723cd523](https://github.com/debuglebowski/slayzone/commit/723cd523))
- **sidebar:** Grid footer, sub-task toggle, ancestor inclusion, archive filter ([beabd168](https://github.com/debuglebowski/slayzone/commit/beabd168))
- **sidebar:** Tree view honors per-project kanban sortBy ([fb45ec84](https://github.com/debuglebowski/slayzone/commit/fb45ec84))

### 💅 Refactors

- **sidebar:** Full-bleed auto-hide overlay matches inline content ([0e139cd7](https://github.com/debuglebowski/slayzone/commit/0e139cd7))

### 🏡 Chore

- **nix:** Update sources to 0.28.0 ([2d94ba61](https://github.com/debuglebowski/slayzone/commit/2d94ba61))

### ❤️ Contributors

- Debuglebowski

## v0.28.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.27.2...v0.28.0)

### 🚀 Enhancements

- **ui:** Show loading state on update download button ([0cd43843](https://github.com/debuglebowski/slayzone/commit/0cd43843))
- **sidebar:** Pluggable view system with tree view + auto-hide ([d2bf2387](https://github.com/debuglebowski/slayzone/commit/d2bf2387))
- **sidebar:** Floating auto-hide card, tree guides, polish ([75802404](https://github.com/debuglebowski/slayzone/commit/75802404))
- **sidebar:** Tree-view task context menu + status filter header ([957446da](https://github.com/debuglebowski/slayzone/commit/957446da))
- **sidebar:** Shut-down-agent menu, terminal-progress dot, project-card polish ([7f258656](https://github.com/debuglebowski/slayzone/commit/7f258656))
- **sidebar:** Tree-view display settings (status, priority) + header polish ([886b21bb](https://github.com/debuglebowski/slayzone/commit/886b21bb))

### 🔥 Performance

- **boot:** Defer mcp + shell-PATH warmup, fix double ready-to-show ([4e848913](https://github.com/debuglebowski/slayzone/commit/4e848913))
- **boot:** Split xterm into lazy chunk, idle-prefetch on App mount ([7cee6f7f](https://github.com/debuglebowski/slayzone/commit/7cee6f7f))
- **boot:** Split material-file-icons + defer posthog chunk fetch ([8229d282](https://github.com/debuglebowski/slayzone/commit/8229d282))

### 🩹 Fixes

- **artifacts:** Recover orphaned files from buggy v127 disk migration ([f3a8bac3](https://github.com/debuglebowski/slayzone/commit/f3a8bac3))
- **artifacts:** Recover orphaned files from buggy v127 disk migration ([4fc6160e](https://github.com/debuglebowski/slayzone/commit/4fc6160e))

### 🏡 Chore

- **nix:** Update sources to 0.27.1 ([ce4e7ee1](https://github.com/debuglebowski/slayzone/commit/ce4e7ee1))
- **nix:** Update sources to 0.27.1 ([55721ac2](https://github.com/debuglebowski/slayzone/commit/55721ac2))

### ❤️ Contributors

- Debuglebowski

## v0.27.2

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.27.1...v0.27.2)

### 🩹 Fixes

- **artifacts:** Recover orphaned files from buggy v127 disk migration ([f3a8bac3](https://github.com/debuglebowski/slayzone/commit/f3a8bac3))

### ❤️ Contributors

- Debuglebowski

## v0.27.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.27.0...v0.27.1)

### 🚀 Enhancements

- **agent-status:** Show column status icon instead of idle dot ([debc9cb6](https://github.com/debuglebowski/slayzone/commit/debc9cb6))
- **editor:** Right-click tab context menu ([fcfd93b3](https://github.com/debuglebowski/slayzone/commit/fcfd93b3))
- **updater:** Restore update-ready toast alongside restart button ([37ab41a4](https://github.com/debuglebowski/slayzone/commit/37ab41a4))

### 🩹 Fixes

- **panels:** Migrate legacy 'assets' id to 'artifacts' in saved order ([734da3fb](https://github.com/debuglebowski/slayzone/commit/734da3fb))

### 📖 Documentation

- **slay-artifacts:** Document artifacts search command ([d81469c9](https://github.com/debuglebowski/slayzone/commit/d81469c9))

### 🏡 Chore

- **chat:** Log inFlight flips to diagnostics ([e951e1c6](https://github.com/debuglebowski/slayzone/commit/e951e1c6))
- **slay-orchestrate:** Reorder frontmatter keys ([a8514b1e](https://github.com/debuglebowski/slayzone/commit/a8514b1e))

### ❤️ Contributors

- Debuglebowski

## v0.27.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.26.2...v0.27.0)

### 🚀 Enhancements

- **chat:** Auto-send "Approved" on plan-mode approval ([e35e0d6f](https://github.com/debuglebowski/slayzone/commit/e35e0d6f))
- **chat:** Tool_result + control_request stdin + reasoning effort ([ee15b6b1](https://github.com/debuglebowski/slayzone/commit/ee15b6b1))
- **chat:** Drop "Default" model option, resolve account default at spawn ([25567aa6](https://github.com/debuglebowski/slayzone/commit/25567aa6))
- **changelog:** Add 'breaking' category ([3409d72a](https://github.com/debuglebowski/slayzone/commit/3409d72a))
- **chat:** Optimistic mode change + send ([c46b5581](https://github.com/debuglebowski/slayzone/commit/c46b5581))
- **chat:** Permission_request + live mode/model/interrupt ([c2d80718](https://github.com/debuglebowski/slayzone/commit/c2d80718))
- **cli:** Slay pty create/split + tabs REST ([617722db](https://github.com/debuglebowski/slayzone/commit/617722db))
- **app:** Agent-status panel ([72c697b8](https://github.com/debuglebowski/slayzone/commit/72c697b8))
- **chat:** Hide AskUserQuestion header pill ([a4bed333](https://github.com/debuglebowski/slayzone/commit/a4bed333))
- **agent-status:** Resurrect panel using idle state ([ece43b3b](https://github.com/debuglebowski/slayzone/commit/ece43b3b))
- **chat:** Align tool cards w/ msg indent + content-fit width ([05f9f23d](https://github.com/debuglebowski/slayzone/commit/05f9f23d))
- **chat:** Wire ChatPanel to backend queue + E2E ([8f09d3de](https://github.com/debuglebowski/slayzone/commit/8f09d3de))
- **artifacts:** Add slay tasks artifacts search ([eab22d2b](https://github.com/debuglebowski/slayzone/commit/eab22d2b))
- **kanban:** Multi-select cards w/ bulk drag and bulk menu ([3fb65151](https://github.com/debuglebowski/slayzone/commit/3fb65151))

### 🩹 Fixes

- **chat:** Vertically center empty-state suggestions ([178a83b9](https://github.com/debuglebowski/slayzone/commit/178a83b9))
- **chat:** Fallback tool body to rawContent ([f8b97a56](https://github.com/debuglebowski/slayzone/commit/f8b97a56))
- **chat:** Rehydrate chat tab state on reload via session registry ([90076a10](https://github.com/debuglebowski/slayzone/commit/90076a10))
- **chat:** Snap timeline to bottom on send and start typing ([0b5ff0f3](https://github.com/debuglebowski/slayzone/commit/0b5ff0f3))
- **chat:** Scope bg shells to OS subprocess via spawn-token ([69536c3e](https://github.com/debuglebowski/slayzone/commit/69536c3e))
- **chat:** Queue live events during hydration to preserve replay ([51578eb0](https://github.com/debuglebowski/slayzone/commit/51578eb0))
- **chat:** Drop orphan bg shells instead of marking 'unknown' ([14e7f529](https://github.com/debuglebowski/slayzone/commit/14e7f529))
- **task:** Cmd+W in editor closes file not task in non-cm views ([228cc532](https://github.com/debuglebowski/slayzone/commit/228cc532))
- **task:** Danger-zone delete no longer closes neighbour tab ([61d372b4](https://github.com/debuglebowski/slayzone/commit/61d372b4))
- **context-manager:** Scrollable MCP panel ([4d1e46a1](https://github.com/debuglebowski/slayzone/commit/4d1e46a1))
- **chat:** Synth interrupted on restore w/ unfinished turn ([235de2f1](https://github.com/debuglebowski/slayzone/commit/235de2f1))
- **task:** Preserve open scratch terminals across restart ([291dbbb1](https://github.com/debuglebowski/slayzone/commit/291dbbb1))
- **chat:** Auto-deny ExitPlanMode permission so SDK unblocks ([53a71aae](https://github.com/debuglebowski/slayzone/commit/53a71aae))
- **chat:** Break long inline code, scroll pre blocks ([479cff54](https://github.com/debuglebowski/slayzone/commit/479cff54))
- **terminal:** Kill chat sessions on terminal status ([b396a655](https://github.com/debuglebowski/slayzone/commit/b396a655))
- **diagnostics:** Guard recordDiagnosticEvent against closed DB ([ed784994](https://github.com/debuglebowski/slayzone/commit/ed784994))

### 💅 Refactors

- Drop 'attention' state + remove notification system ([a4b6d8d1](https://github.com/debuglebowski/slayzone/commit/a4b6d8d1))
- **projects:** Rename terminal-activity automation labels to agent ([b065ba92](https://github.com/debuglebowski/slayzone/commit/b065ba92))
- **chat:** Drop loop functionality in agent chat mode ([ccff30c7](https://github.com/debuglebowski/slayzone/commit/ccff30c7))
- **artifacts:** Finish rename leftovers ([eafb7a92](https://github.com/debuglebowski/slayzone/commit/eafb7a92))

### 📖 Documentation

- **release:** Add breaking changelog category ([ffd33326](https://github.com/debuglebowski/slayzone/commit/ffd33326))

### 🏡 Chore

- **nix:** Update sources to 0.26.2 ([372f39dc](https://github.com/debuglebowski/slayzone/commit/372f39dc))

### ✅ Tests

- **e2e:** Fix tabs REST spec — fetch via main proc to bypass CSP ([b6281d16](https://github.com/debuglebowski/slayzone/commit/b6281d16))

### ❤️ Contributors

- Debuglebowski

## v0.26.2

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.26.1...v0.26.2)

### 🚀 Enhancements

- **chat:** Display agent background shells in chat panel ([059ed83e](https://github.com/debuglebowski/slayzone/commit/059ed83e))
- **browser:** Add CLI command to create new tabs ([5480260f](https://github.com/debuglebowski/slayzone/commit/5480260f))
- **chat:** Display agent background shells in chat panel ([245541cb](https://github.com/debuglebowski/slayzone/commit/245541cb))
- **browser:** Add CLI command to create new tabs ([325b8e6a](https://github.com/debuglebowski/slayzone/commit/325b8e6a))
- **updater:** Hourly check + top-right restart button ([3255cd84](https://github.com/debuglebowski/slayzone/commit/3255cd84))
- **assets:** Default unknown ext to markdown, expand code ext map ([81fb30fd](https://github.com/debuglebowski/slayzone/commit/81fb30fd))
- **diagnostics:** Idle-paced chunked retention ([1d1285d0](https://github.com/debuglebowski/slayzone/commit/1d1285d0))
- **chat:** Add model dropdown to chat footer ([572297d9](https://github.com/debuglebowski/slayzone/commit/572297d9))
- **lifecycle:** Boot sentinel, lock self-heal, update telemetry ([9ba41d55](https://github.com/debuglebowski/slayzone/commit/9ba41d55))
- **chat:** Nest sub-agent children + link plumbing ([235acf38](https://github.com/debuglebowski/slayzone/commit/235acf38))
- **chat:** Hide empty thinking blocks ([8c902b86](https://github.com/debuglebowski/slayzone/commit/8c902b86))
- **chat:** Width setting, display popover, layout cleanup ([5fbd6b84](https://github.com/debuglebowski/slayzone/commit/5fbd6b84))
- **chat:** Toggle for per-turn meta footer ([ef59f1c9](https://github.com/debuglebowski/slayzone/commit/ef59f1c9))

### 🏡 Chore

- **nix:** Update sources to 0.26.0 ([c5e4e6de](https://github.com/debuglebowski/slayzone/commit/c5e4e6de))

### ❤️ Contributors

- Debuglebowski

## v0.26.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.26.0...v0.26.1)

### 🚀 Enhancements

- **chat:** Display agent background shells in chat panel ([059ed83e](https://github.com/debuglebowski/slayzone/commit/059ed83e))
- **browser:** Add CLI command to create new tabs ([5480260f](https://github.com/debuglebowski/slayzone/commit/5480260f))

### ❤️ Contributors

- Debuglebowski

## v0.26.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.25.0...v0.26.0)

### 🚀 Enhancements

- **chat:** Live status label on typing indicator ([7f56d029](https://github.com/debuglebowski/slayzone/commit/7f56d029))
- **chat:** Rich sub-agent rows + drop hook noise ([d013ca45](https://github.com/debuglebowski/slayzone/commit/d013ca45))
- **chat:** Esc pops unanswered turn into input ([3cde615f](https://github.com/debuglebowski/slayzone/commit/3cde615f))
- **chat:** Usage-based tiebreak in autocomplete ranking ([14e20ee7](https://github.com/debuglebowski/slayzone/commit/14e20ee7))

### 🩹 Fixes

- **browser:** Gate reparentView attach on visibility ([69e059a4](https://github.com/debuglebowski/slayzone/commit/69e059a4))
- **cli:** Slay init accepts --project; modal passes id + dev flag ([802c3004](https://github.com/debuglebowski/slayzone/commit/802c3004))
- **chat:** Plain interrupted text + indent sub-agent row ([f1b41e6d](https://github.com/debuglebowski/slayzone/commit/f1b41e6d))
- **chat:** Server-authoritative chat-mode pill, no revert race ([7f4dc0e9](https://github.com/debuglebowski/slayzone/commit/7f4dc0e9))
- **projects:** Init automation selects from project config ([fd6b3778](https://github.com/debuglebowski/slayzone/commit/fd6b3778))

### 📖 Documentation

- **claude.md:** Reformat lists and tables ([a7c1399d](https://github.com/debuglebowski/slayzone/commit/a7c1399d))

### 🏡 Chore

- **nix:** Update sources to 0.25.0 ([94b288d3](https://github.com/debuglebowski/slayzone/commit/94b288d3))

### ❤️ Contributors

- Debuglebowski

## v0.25.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.24.0...v0.25.0)

### 🚀 Enhancements

- **sidebar:** Restore last active tab on project switch ([d833ef18](https://github.com/debuglebowski/slayzone/commit/d833ef18))
- **browser:** Wire Cmd+F find via scope-aware shortcut registry ([81836a1e](https://github.com/debuglebowski/slayzone/commit/81836a1e))
- **file-editor:** TOC outline + minimap toggles for markdown ([44177980](https://github.com/debuglebowski/slayzone/commit/44177980))
- **browser:** Drag-reorder tabs in browser panel ([99d36251](https://github.com/debuglebowski/slayzone/commit/99d36251))
- **worktrees:** Per-repo+submodule git panel discovery ([5bf9e81a](https://github.com/debuglebowski/slayzone/commit/5bf9e81a))
- **chat:** Mode UI, loop, search, links, context menu ([63865538](https://github.com/debuglebowski/slayzone/commit/63865538))
- **chat:** Focus composer on background click ([6829583b](https://github.com/debuglebowski/slayzone/commit/6829583b))
- **browser:** Add listViews diagnostic for WCV inventory ([91640f5a](https://github.com/debuglebowski/slayzone/commit/91640f5a))
- **task-windows:** Detach task into secondary window w/ panel claim ([e4332883](https://github.com/debuglebowski/slayzone/commit/e4332883))
- **browser:** Rename tab via double-click, fix drag skew ([b8033afb](https://github.com/debuglebowski/slayzone/commit/b8033afb))
- **git-panel:** Repo dropdown dynamic width + nowrap items, check left ([98c97a96](https://github.com/debuglebowski/slayzone/commit/98c97a96))
- **automations:** AI action type w/ DB-backed headless templates ([ceaf48e3](https://github.com/debuglebowski/slayzone/commit/ceaf48e3))
- **context-manager:** Rename Disk/App/Config labels to File/Database ([5e070db7](https://github.com/debuglebowski/slayzone/commit/5e070db7))
- **settings:** Headless command field on AI provider editor ([5a44e840](https://github.com/debuglebowski/slayzone/commit/5a44e840))
- **chat:** Block mode switch during stream, drop confirm modal ([db9ccc78](https://github.com/debuglebowski/slayzone/commit/db9ccc78))
- **chat-autocomplete:** Merge-rank across sources at same trigger ([61e2080c](https://github.com/debuglebowski/slayzone/commit/61e2080c))
- **worktrees:** Submodule pill, hide repo selector when single repo ([c69dacd6](https://github.com/debuglebowski/slayzone/commit/c69dacd6))
- **website:** Footer nav links on site + home ([b399cd5f](https://github.com/debuglebowski/slayzone/commit/b399cd5f))
- **website:** Expand explode mode copy + key points aside on feature pages ([0a786cf8](https://github.com/debuglebowski/slayzone/commit/0a786cf8))
- **chat:** Paginate timeline with "Show earlier" button ([6ccf3347](https://github.com/debuglebowski/slayzone/commit/6ccf3347))
- **chat:** Add `auto` permission mode w/ eligibility detection ([899e25a7](https://github.com/debuglebowski/slayzone/commit/899e25a7))
- **chat:** Render ExitPlanMode plan as prominent card ([855c8089](https://github.com/debuglebowski/slayzone/commit/855c8089))
- **chat:** Shift+Tab cycles agent mode panel-wide ([1039c38e](https://github.com/debuglebowski/slayzone/commit/1039c38e))
- **task-terminals:** Focus chat input on tab activate ([4437c419](https://github.com/debuglebowski/slayzone/commit/4437c419))
- **website:** Pricing page + Product schema ([0ed705a2](https://github.com/debuglebowski/slayzone/commit/0ed705a2))
- **website:** Dynamic /comparison/[competitor] from canon editorial ([bb17cd82](https://github.com/debuglebowski/slayzone/commit/bb17cd82))

### 🩹 Fixes

- **chat:** Replace hand-rolled stick-to-bottom w/ use-stick-to-bottom ([dac75dd9](https://github.com/debuglebowski/slayzone/commit/dac75dd9))
- **git-diff:** Hide turns header when no diffs ([9543a74c](https://github.com/debuglebowski/slayzone/commit/9543a74c))
- **chat:** Atomic reset + sessionId-tagged exits ([e7a4bb87](https://github.com/debuglebowski/slayzone/commit/e7a4bb87))
- **chat:** Reap chat session on tab close ([88e8af97](https://github.com/debuglebowski/slayzone/commit/88e8af97))
- **pty:** Adapter-encoded submit; CR not LF for Enter ([9723e726](https://github.com/debuglebowski/slayzone/commit/9723e726))
- **browser-views:** Skip wc.focus() when window bgnd ([515da487](https://github.com/debuglebowski/slayzone/commit/515da487))
- **worktrees:** Match task init-git screen to home ([2d9cca0b](https://github.com/debuglebowski/slayzone/commit/2d9cca0b))
- **integrations:** Provision worktree on imported task creation ([#84](https://github.com/debuglebowski/slayzone/pull/84))
- **chat:** Stop button preserves session via kill+resume ([d17e9d8e](https://github.com/debuglebowski/slayzone/commit/d17e9d8e))
- **website:** Use trailing-slash URLs to match dir-format build ([aec3eca9](https://github.com/debuglebowski/slayzone/commit/aec3eca9))
- **website:** Exclude iframe-only demo pages from sitemap + noindex ([af242dc5](https://github.com/debuglebowski/slayzone/commit/af242dc5))
- **chat:** Filter non-renderable timeline items so virtualizer matches DOM ([9ef9cbfe](https://github.com/debuglebowski/slayzone/commit/9ef9cbfe))
- **task:** Age-based temp task cleanup (was tab-list) ([4b46ece3](https://github.com/debuglebowski/slayzone/commit/4b46ece3))
- **chat:** Sync UI mode pill with subprocess permission mode ([f6635481](https://github.com/debuglebowski/slayzone/commit/f6635481))

### 💅 Refactors

- **chat:** Drop virtualizer, render timeline directly ([036f7185](https://github.com/debuglebowski/slayzone/commit/036f7185))
- **website:** Isolate anims, drop iframe ([7b01e14f](https://github.com/debuglebowski/slayzone/commit/7b01e14f))
- **website:** Switch URLs to no-trailing-slash ([f359cb41](https://github.com/debuglebowski/slayzone/commit/f359cb41))

### 📖 Documentation

- **skills:** Commit skill defaults to session-only scope ([92cadac4](https://github.com/debuglebowski/slayzone/commit/92cadac4))

### 🏡 Chore

- **nix:** Update sources to 0.24.0 ([bafb560e](https://github.com/debuglebowski/slayzone/commit/bafb560e))
- **website:** Add SEO regression checks ([35880c5d](https://github.com/debuglebowski/slayzone/commit/35880c5d))
- **chat:** Perf baseline scaffold + replay harness ([c7c9076c](https://github.com/debuglebowski/slayzone/commit/c7c9076c))
- **chat:** Drop @tanstack/react-virtual dep ([0ba7440c](https://github.com/debuglebowski/slayzone/commit/0ba7440c))

### ❤️ Contributors

- Debuglebowski

## v0.24.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.23.2...v0.24.0)

### 🚀 Enhancements

- **tags:** Unique color per project + dedup migration ([44b0a629](https://github.com/debuglebowski/slayzone/commit/44b0a629))
- **kanban:** Drag to/from blocked column toggles flag ([f33126d0](https://github.com/debuglebowski/slayzone/commit/f33126d0))
- **clipboard:** Copy/paste files in editor + assets via OS clipboard ([6d8f88b7](https://github.com/debuglebowski/slayzone/commit/6d8f88b7))
- **assets:** Paste/drop images into description editor + chat ([3eb8b07e](https://github.com/debuglebowski/slayzone/commit/3eb8b07e))
- **editor:** Render HTML in markdown editor with src/link resolution ([3978d0de](https://github.com/debuglebowski/slayzone/commit/3978d0de))
- **editor:** Click read-only markdown preview to focus source line ([2f64eea3](https://github.com/debuglebowski/slayzone/commit/2f64eea3))
- **browser:** Cmd+shift-click → external open ([8f803268](https://github.com/debuglebowski/slayzone/commit/8f803268))
- **editor:** Add markdown settings banner w/ persistent open state ([ca6d44a8](https://github.com/debuglebowski/slayzone/commit/ca6d44a8))
- **browser:** Per-tab targeting for slay browser CLI ([0b39e4f1](https://github.com/debuglebowski/slayzone/commit/0b39e4f1))
- **automations:** Catchup-on-start for missed cron fires ([d4e849af](https://github.com/debuglebowski/slayzone/commit/d4e849af))

### 🔥 Performance

- **worktrees:** Clone via APFS cp -cR for ignored-file copy ([1e92a642](https://github.com/debuglebowski/slayzone/commit/1e92a642))

### 🩹 Fixes

- **task:** Html asset preview executes scripts via slz-file:// ([ab64502e](https://github.com/debuglebowski/slayzone/commit/ab64502e))
- **tabs:** Exclude context manager from Ctrl+Tab cycle ([2804cb8c](https://github.com/debuglebowski/slayzone/commit/2804cb8c))
- **task:** Html asset preview executes scripts via slz-file:// ([64e65a70](https://github.com/debuglebowski/slayzone/commit/64e65a70))
- **tabs:** Exclude context manager from Ctrl+Tab cycle ([a40a0d78](https://github.com/debuglebowski/slayzone/commit/a40a0d78))
- **assets:** No task switch on CLI open-asset ([3034424f](https://github.com/debuglebowski/slayzone/commit/3034424f))
- **browser:** Pinch zoom on all WCV tabs ([cc60d920](https://github.com/debuglebowski/slayzone/commit/cc60d920))
- **diff-panel:** Hoist turns chip row out of snapshot-gated block ([38eaae95](https://github.com/debuglebowski/slayzone/commit/38eaae95))
- **agent-turns:** Swap HEAD-equality for content-based consumed check ([6430d6ae](https://github.com/debuglebowski/slayzone/commit/6430d6ae))

### 💅 Refactors

- **agent-turns:** Store HEAD-at-snap on row, drop git-spawn filter ([c391e721](https://github.com/debuglebowski/slayzone/commit/c391e721))
- **agent-turns:** Store HEAD-at-snap on row, drop git-spawn filter ([9ec2c0ee](https://github.com/debuglebowski/slayzone/commit/9ec2c0ee))
- **project-settings:** Nest Tags under Tasks, rename Templates ([43b44fb6](https://github.com/debuglebowski/slayzone/commit/43b44fb6))
- **assets:** Drop size/words/lines stats from toolbar ([08fada6a](https://github.com/debuglebowski/slayzone/commit/08fada6a))
- **editor:** Consolidate markdown editors into RichTextEditor ([ef4f5ec1](https://github.com/debuglebowski/slayzone/commit/ef4f5ec1))

### 🏡 Chore

- **nix:** Update sources to 0.23.1 ([52b379ac](https://github.com/debuglebowski/slayzone/commit/52b379ac))

### ✅ Tests

- **assets:** Cover sync banner positioning + caret survival ([eeec8710](https://github.com/debuglebowski/slayzone/commit/eeec8710))

### ❤️ Contributors

- Debuglebowski

## v0.23.2

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.23.1...v0.23.2)

### 🩹 Fixes

- **task:** Html asset preview executes scripts via slz-file:// ([ab64502e](https://github.com/debuglebowski/slayzone/commit/ab64502e))
- **tabs:** Exclude context manager from Ctrl+Tab cycle ([2804cb8c](https://github.com/debuglebowski/slayzone/commit/2804cb8c))

### 💅 Refactors

- **agent-turns:** Store HEAD-at-snap on row, drop git-spawn filter ([c391e721](https://github.com/debuglebowski/slayzone/commit/c391e721))

### 🏡 Chore

- **nix:** Update sources to 0.23.0 ([57420151](https://github.com/debuglebowski/slayzone/commit/57420151))

### ❤️ Contributors

- Debuglebowski

## v0.23.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.23.0...v0.23.1)

### 🩹 Fixes

- **task:** Drop self-reference from Sub-tasks panel ([5ed0a888](https://github.com/debuglebowski/slayzone/commit/5ed0a888))
- **markdown:** Render html in editor + assets preview ([4f18adc5](https://github.com/debuglebowski/slayzone/commit/4f18adc5))
- **agent-turns:** Drop turns whose snap parent diverged from HEAD ([4f654ff7](https://github.com/debuglebowski/slayzone/commit/4f654ff7))

### ❤️ Contributors

- Debuglebowski

## v0.23.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.22.0...v0.23.0)

### 🚀 Enhancements

- **task-terminals:** Remove width clamps on agent overview sidebar ([7a78bd53](https://github.com/debuglebowski/slayzone/commit/7a78bd53))
- **task-assets:** Side-by-side diff for asset versions ([ebff234b](https://github.com/debuglebowski/slayzone/commit/ebff234b))
- **panels:** Dnd reorder in settings, unified home + task order ([a3bae103](https://github.com/debuglebowski/slayzone/commit/a3bae103))
- **worktrees:** Revamp diff viewer ([1d438fa7](https://github.com/debuglebowski/slayzone/commit/1d438fa7))
- **assets:** Add loading state to assets panel ([ea3b66bc](https://github.com/debuglebowski/slayzone/commit/ea3b66bc))
- **agent-turns:** Track agent turn boundaries with scoped diffs ([9519f633](https://github.com/debuglebowski/slayzone/commit/9519f633))
- **worktrees:** Push-based fs watcher + diff store ([55ba6865](https://github.com/debuglebowski/slayzone/commit/55ba6865))
- **settings:** Reorderable + toggleable git sub-tabs ([972f991a](https://github.com/debuglebowski/slayzone/commit/972f991a))
- **agent-turns:** Filter empty-diff turns at list time ([ebb35645](https://github.com/debuglebowski/slayzone/commit/ebb35645))
- **worktrees:** Emit watcher-failure → renderer tightens poll ([392046ba](https://github.com/debuglebowski/slayzone/commit/392046ba))
- **task:** Persist git panel active sub-tab per task ([672e84de](https://github.com/debuglebowski/slayzone/commit/672e84de))
- **worktrees:** Turn pill tooltips + filter garbled legacy prompts ([43869d3d](https://github.com/debuglebowski/slayzone/commit/43869d3d))
- **task:** TaskEvents bus + onReachedTerminal invariant ([ed3b469a](https://github.com/debuglebowski/slayzone/commit/ed3b469a))
- **cli:** Tasks commands → REST API ([3310f23a](https://github.com/debuglebowski/slayzone/commit/3310f23a))
- **pty:** Force-respawn — slay pty respawn ([d6c1a679](https://github.com/debuglebowski/slayzone/commit/d6c1a679))
- **cli:** Pty type + key helper subcommands ([2890043b](https://github.com/debuglebowski/slayzone/commit/2890043b))
- **worktrees:** Recursive file selection in copy-files dialog ([#76](https://github.com/debuglebowski/slayzone/pull/76))
- **chat:** Fuzzy slash search via fzf ([b6c0b13c](https://github.com/debuglebowski/slayzone/commit/b6c0b13c))
- **settings:** Default tab display mode (Terminal/Chat) ([54b1506b](https://github.com/debuglebowski/slayzone/commit/54b1506b))
- **file-editor:** Render mermaid diagrams in markdown split view ([#80](https://github.com/debuglebowski/slayzone/pull/80))

### 🩹 Fixes

- **kanban:** Restore overflow scrollbars ([17725947](https://github.com/debuglebowski/slayzone/commit/17725947))
- **projects:** Automation never un-completes or un-cancels tasks ([5c2cb60a](https://github.com/debuglebowski/slayzone/commit/5c2cb60a))
- **cli:** Tasks list --json missing description ([#78](https://github.com/debuglebowski/slayzone/pull/78))
- **terminal:** Raise fd limit + answer OSC queries ([da9ef3a3](https://github.com/debuglebowski/slayzone/commit/da9ef3a3))
- **task-terminals:** Unbold agent overview root row ([2d6a361b](https://github.com/debuglebowski/slayzone/commit/2d6a361b))
- **worktrees:** Export getGitWatcher/closeGitWatcher ([928c3549](https://github.com/debuglebowski/slayzone/commit/928c3549))
- **terminal:** Fall back to homedir when PTY cwd is unreadable ([e8d2609a](https://github.com/debuglebowski/slayzone/commit/e8d2609a))
- **agent-turns:** Snapshot always commits w/ parent=HEAD, dedupe by diff ([91c44b11](https://github.com/debuglebowski/slayzone/commit/91c44b11))
- **agent-turns:** Strict worktree path match in onChanged ([3bc4f77f](https://github.com/debuglebowski/slayzone/commit/3bc4f77f))
- **worktrees:** Turn numbering newest=highest in GitDiffPanel ([1914bd24](https://github.com/debuglebowski/slayzone/commit/1914bd24))
- **worktrees:** SBS diff single scroll per column, halves synced ([7a925315](https://github.com/debuglebowski/slayzone/commit/7a925315))
- **agent-turns:** Drop raw PTY stdin from prompt_preview ([101b488f](https://github.com/debuglebowski/slayzone/commit/101b488f))
- **task-terminals:** Preserve temp task on chat toggle ([52f90d18](https://github.com/debuglebowski/slayzone/commit/52f90d18))
- **chat:** Inject SLAYZONE_TASK_ID + enriched PATH into chat SDK ([c15b651b](https://github.com/debuglebowski/slayzone/commit/c15b651b))
- **worktrees:** Enforce ancestor-excludes-descendant invariant in copy-files dialog ([763f363d](https://github.com/debuglebowski/slayzone/commit/763f363d))
- **task:** Drop wheel-zoom wrapper for mermaid asset preview ([699f24b4](https://github.com/debuglebowski/slayzone/commit/699f24b4))

### 💅 Refactors

- **ui:** Extract PulseGrid to shared/ui ([3ad00dde](https://github.com/debuglebowski/slayzone/commit/3ad00dde))
- **worktrees:** Mark applied highlights via WeakSet, keep parse cache pure ([0b6e56d8](https://github.com/debuglebowski/slayzone/commit/0b6e56d8))
- **app:** Split mcp-server into mcp-tools + rest-api ([22e07e44](https://github.com/debuglebowski/slayzone/commit/22e07e44))
- **cli:** Split tasks.ts into per-command modules ([301c9815](https://github.com/debuglebowski/slayzone/commit/301c9815))
- **task:** Extract ops/ + events from handlers.ts ([70c22d80](https://github.com/debuglebowski/slayzone/commit/70c22d80))
- **app:** Split mcp-tools + rest-api per task op + harnesses ([db3b343b](https://github.com/debuglebowski/slayzone/commit/db3b343b))
- **ui:** Unify terminal state dot + progress ring → TerminalProgressDot ([3b00f3a0](https://github.com/debuglebowski/slayzone/commit/3b00f3a0))
- **automations:** TEMPLATE_VARIABLES single source ([49766492](https://github.com/debuglebowski/slayzone/commit/49766492))
- **settings:** Drop labs flags for agent panel + label ([fa4c07e2](https://github.com/debuglebowski/slayzone/commit/fa4c07e2))
- **terminal:** Regroup ai context menu items ([996c160b](https://github.com/debuglebowski/slayzone/commit/996c160b))
- **markdown:** Extract shared MermaidBlock package ([#81](https://github.com/debuglebowski/slayzone/pull/81))

### 📖 Documentation

- **slay:** Add `slay init` to CLI reference ([c66cd1ef](https://github.com/debuglebowski/slayzone/commit/c66cd1ef))
- **skills:** Regen slay SKILL.md reference ([e669b45c](https://github.com/debuglebowski/slayzone/commit/e669b45c))
- **release:** Dedupe changelog entries by feature not commit ([280136a8](https://github.com/debuglebowski/slayzone/commit/280136a8))
- **skills:** Expand slay-pty ref with type/key/respawn ([b7d67865](https://github.com/debuglebowski/slayzone/commit/b7d67865))

### 🏡 Chore

- **nix:** Update sources to 0.22.0 ([08b75794](https://github.com/debuglebowski/slayzone/commit/08b75794))
- **skills:** Remove sync-slay-skill ([6971b2b2](https://github.com/debuglebowski/slayzone/commit/6971b2b2))
- Gitignore .plans/ ([c24b00aa](https://github.com/debuglebowski/slayzone/commit/c24b00aa))

### ✅ Tests

- **worktrees:** Add store/highlight/parse-diff cache tests ([b889f282](https://github.com/debuglebowski/slayzone/commit/b889f282))
- **e2e:** Cli automation trigger spec ([099d55e8](https://github.com/debuglebowski/slayzone/commit/099d55e8))

### ❤️ Contributors

- Debuglebowski
- Kalle
- Nadim ([@nadimest](https://github.com/nadimest))
- Ian Thorslund
- Kdrapel ([@kdrapel](https://github.com/kdrapel))

## v0.22.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.21.0...v0.22.0)

### 🚀 Enhancements

- **task:** Add progress field (0-100) w/ UI + CLI ([723f6de2](https://github.com/debuglebowski/slayzone/commit/723f6de2))
- **skills:** Resync builtin skills + expand CLI reference ([dfa7d72f](https://github.com/debuglebowski/slayzone/commit/dfa7d72f))
- **app:** Hide task tabs + show count in explode mode ([b733bf6b](https://github.com/debuglebowski/slayzone/commit/b733bf6b))
- **labs:** Gate Agent panel rename behind labs flag ([8656ceda](https://github.com/debuglebowski/slayzone/commit/8656ceda))
- **tasks:** Persist manager_mode per task + recursive subtask query ([70943e00](https://github.com/debuglebowski/slayzone/commit/70943e00))
- **task-terminals:** Agent overview sidebar + manager-mode orchestrator ([ab157dd5](https://github.com/debuglebowski/slayzone/commit/ab157dd5))
- **task-terminals:** Agent sidebar polish — tree lines, status, progress ([1c14b4a8](https://github.com/debuglebowski/slayzone/commit/1c14b4a8))
- **cli:** Slay init wrapper — instructions + skills bootstrap ([b4952aa7](https://github.com/debuglebowski/slayzone/commit/b4952aa7))
- **task-terminals:** Agent sidebar row context menu ([c1554457](https://github.com/debuglebowski/slayzone/commit/c1554457))
- **kanban:** Progress ring around blob, gray fallback ([9cd4d573](https://github.com/debuglebowski/slayzone/commit/9cd4d573))
- **task-terminals:** Hide terminal during agent overview resize ([d682360f](https://github.com/debuglebowski/slayzone/commit/d682360f))
- **assets-panel:** Persist folder expanded state per task ([17738d94](https://github.com/debuglebowski/slayzone/commit/17738d94))

### 🩹 Fixes

- **cli:** Hint alt DB when openDb misses ([35bbdcb9](https://github.com/debuglebowski/slayzone/commit/35bbdcb9))
- **app:** Anchor overlay views in explode mode ([408c95e1](https://github.com/debuglebowski/slayzone/commit/408c95e1))
- **renderer:** Allow blob workers in CSP for Vite HMR ([5de14de9](https://github.com/debuglebowski/slayzone/commit/5de14de9))
- **file-editor:** Close/flag tabs when underlying file deleted ([0c63dbf5](https://github.com/debuglebowski/slayzone/commit/0c63dbf5))
- **ai-config:** Scrub orphan marketplace metadata on seed ([e9286eca](https://github.com/debuglebowski/slayzone/commit/e9286eca))

### 💅 Refactors

- **ui:** Rename Terminal panel label to Agent ([dbf7755d](https://github.com/debuglebowski/slayzone/commit/dbf7755d))

### 📖 Documentation

- **cli:** Slay init — rewrite INSTRUCTIONS ([8ae04c02](https://github.com/debuglebowski/slayzone/commit/8ae04c02))
- **release:** Add auto-title step ([c28ab443](https://github.com/debuglebowski/slayzone/commit/c28ab443))

### 🏡 Chore

- **skills:** Resync builtin slay skill docs + register sync-slay-skill ([3e5d6a93](https://github.com/debuglebowski/slayzone/commit/3e5d6a93))

### ❤️ Contributors

- Debuglebowski

## v0.21.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.20.0...v0.21.0)

### 🚀 Enhancements

- **theme:** Reskin slay dark Ghostty-inspired with white text ([8796a0c1](https://github.com/debuglebowski/slayzone/commit/8796a0c1))
- **cli:** Open asset in UI after create/upload ([9d24090d](https://github.com/debuglebowski/slayzone/commit/9d24090d))
- **editor:** Auto-expand compacted folders to first branch point ([d7ed28e4](https://github.com/debuglebowski/slayzone/commit/d7ed28e4))
- **git:** Add stash tab to unified git panel ([a5c7ef72](https://github.com/debuglebowski/slayzone/commit/a5c7ef72))
- **projects:** Toast when locked project blocks new tabs ([39aef83f](https://github.com/debuglebowski/slayzone/commit/39aef83f))
- **web-panels:** Migrate from webview to WebContentsView ([f3af76b5](https://github.com/debuglebowski/slayzone/commit/f3af76b5))
- **processes:** Show server URL pill, move pills to bottom ([ecca533e](https://github.com/debuglebowski/slayzone/commit/ecca533e))
- **zen-mode:** Add icon toggle, hide task header ([03cf1c33](https://github.com/debuglebowski/slayzone/commit/03cf1c33))
- **processes:** URL pill opens in browser panel ([5cb9319e](https://github.com/debuglebowski/slayzone/commit/5cb9319e))
- **website:** Add og-preview.jpg + build:og script ([c2b572b1](https://github.com/debuglebowski/slayzone/commit/c2b572b1))
- **website:** Add Features + Comparison to nav ([92172873](https://github.com/debuglebowski/slayzone/commit/92172873))
- **skills:** Add slay-orchestrate local skill ([5dc862ee](https://github.com/debuglebowski/slayzone/commit/5dc862ee))
- **website:** JSON-LD SoftwareApplication schema on homepage ([3ead33d8](https://github.com/debuglebowski/slayzone/commit/3ead33d8))
- **website:** Tighten meta descriptions for AI-search queries ([952bc25d](https://github.com/debuglebowski/slayzone/commit/952bc25d))
- **website:** Add FAQPage JSON-LD on /faq ([7cfa0420](https://github.com/debuglebowski/slayzone/commit/7cfa0420))
- **website:** Add llms.txt endpoint for AI crawlers ([f5dd5541](https://github.com/debuglebowski/slayzone/commit/f5dd5541))
- **task:** Copy task ID button in settings header ([a946a131](https://github.com/debuglebowski/slayzone/commit/a946a131))
- **task:** Enrich explode-mode header ([3baa6274](https://github.com/debuglebowski/slayzone/commit/3baa6274))
- **task:** Reparent tasks via update (CLI + MCP + UI) ([7ea63b6d](https://github.com/debuglebowski/slayzone/commit/7ea63b6d))
- **task:** In-asset search highlight + jump in both raw and preview ([4e5ce340](https://github.com/debuglebowski/slayzone/commit/4e5ce340))
- **task-assets:** Content-addressed version history for assets ([8ae384bb](https://github.com/debuglebowski/slayzone/commit/8ae384bb))
- **chat:** Structured chat transport w/ autocomplete + streaming ([5e68fad3](https://github.com/debuglebowski/slayzone/commit/5e68fad3))
- **task-assets:** Version tree w/ current pointer, lock rule, and modal ([47758ebe](https://github.com/debuglebowski/slayzone/commit/47758ebe))
- **task:** Clickable sub-task status icon w/ popover ([35d5a49e](https://github.com/debuglebowski/slayzone/commit/35d5a49e))
- **task-assets:** Review fixes — HEAD=current, diff default, prune guard, CLI set-current, UI polish ([8eac2ddb](https://github.com/debuglebowski/slayzone/commit/8eac2ddb))
- **browser:** Enable trackpad pinch zoom (1x–3x) ([b164d45a](https://github.com/debuglebowski/slayzone/commit/b164d45a))
- **task-terminals:** Add "Enable chat" to header menu + widen ctx menu ([7bab3452](https://github.com/debuglebowski/slayzone/commit/7bab3452))
- **task:** Settings cards use grid w/ fit-content share ([f6bfb003](https://github.com/debuglebowski/slayzone/commit/f6bfb003))
- **chat:** Resilient reset + streaming UX + idle state + effort + queue ([b524d2f4](https://github.com/debuglebowski/slayzone/commit/b524d2f4))
- **skills:** Add comparison-page skill ([6083005f](https://github.com/debuglebowski/slayzone/commit/6083005f))
- **worktrees:** Export DiffView + GhMarkdown + diff types ([83ac9108](https://github.com/debuglebowski/slayzone/commit/83ac9108))
- **chat:** Loading state during history replay ([8c196bb6](https://github.com/debuglebowski/slayzone/commit/8c196bb6))
- **worktrees:** Auto-init submodules on worktree create ([9891b6d8](https://github.com/debuglebowski/slayzone/commit/9891b6d8))
- **worktrees:** Color-code worktree list and never color-code main worktree ([#75](https://github.com/debuglebowski/slayzone/pull/75))
- **explode:** Size grid cols by available width ([183bb139](https://github.com/debuglebowski/slayzone/commit/183bb139))
- **terminal:** Persist chat history across app reload ([6953645b](https://github.com/debuglebowski/slayzone/commit/6953645b))
- **website:** Add Superset.sh head-to-head page ([725a7028](https://github.com/debuglebowski/slayzone/commit/725a7028))
- **website:** Add ?static flag to freeze hero animations ([15282311](https://github.com/debuglebowski/slayzone/commit/15282311))

### 🩹 Fixes

- **file-editor:** Show rename input for directory entries ([ce6f05c2](https://github.com/debuglebowski/slayzone/commit/ce6f05c2))
- **file-editor:** Prevent Escape from triggering rename via onBlur ([bece1b70](https://github.com/debuglebowski/slayzone/commit/bece1b70))
- **website:** Switch to clean URLs, drop .html suffixes ([07a916be](https://github.com/debuglebowski/slayzone/commit/07a916be))
- **import:** Defer FK checks + auto-derive FK remap ([b3e93048](https://github.com/debuglebowski/slayzone/commit/b3e93048))
- **markdown:** Match wide-mode horizontal pad to vertical ([aa3633de](https://github.com/debuglebowski/slayzone/commit/aa3633de))
- **website:** SSR download button href fallback ([7673eeae](https://github.com/debuglebowski/slayzone/commit/7673eeae))
- **tasks:** Allow new-task modal in locked project ([c0e92518](https://github.com/debuglebowski/slayzone/commit/c0e92518))
- **task:** Stop new-task modal flashing state during close ([80f3b868](https://github.com/debuglebowski/slayzone/commit/80f3b868))
- **task:** Scope Cmd+D to focused cell in explode mode ([80acdcfa](https://github.com/debuglebowski/slayzone/commit/80acdcfa))
- **task:** Settings panel overflow with long sub-task list ([35da7e71](https://github.com/debuglebowski/slayzone/commit/35da7e71))
- **terminal:** Trim trailing spaces from copied selection ([6f59279f](https://github.com/debuglebowski/slayzone/commit/6f59279f))
- **browser:** Ignore sub-frame did-fail-load ([67e13510](https://github.com/debuglebowski/slayzone/commit/67e13510))
- **usage:** Harden provider fetch against transient net::ERR_FAILED ([8a96cb47](https://github.com/debuglebowski/slayzone/commit/8a96cb47))
- **task:** Subtasks min-h when few, flex-1 when many ([fbef03c3](https://github.com/debuglebowski/slayzone/commit/fbef03c3))
- **cli:** Make subtask-add parent an option so title default works ([#72](https://github.com/debuglebowski/slayzone/pull/72))
- **terminal:** Revive PTY on task status done→in_progress ([50f15aa1](https://github.com/debuglebowski/slayzone/commit/50f15aa1))
- **worktrees:** Authoritative color registry, no tab/panel divergence ([530ddec1](https://github.com/debuglebowski/slayzone/commit/530ddec1))
- **file-editor:** Preserve expandedFolders + robust Escape on rename ([e5187c68](https://github.com/debuglebowski/slayzone/commit/e5187c68))
- **agent-panel:** Add idle TerminalState mapping ([7ca25ff0](https://github.com/debuglebowski/slayzone/commit/7ca25ff0))
- **worktrees:** Color on task mutations + tests + detect-fail cache ([c1f2adf1](https://github.com/debuglebowski/slayzone/commit/c1f2adf1))
- **terminal:** Route dropped/pasted paths via xterm paste() ([54e7425f](https://github.com/debuglebowski/slayzone/commit/54e7425f))
- **terminal:** Inline non-image file paths on drop/paste ([7a9556ba](https://github.com/debuglebowski/slayzone/commit/7a9556ba))

### 💅 Refactors

- **theme:** Sweep palette classes to theme tokens ([70f06a36](https://github.com/debuglebowski/slayzone/commit/70f06a36))
- **file-editor:** Extract renderRenameInput helper for tree entries ([91c1c4e2](https://github.com/debuglebowski/slayzone/commit/91c1c4e2))

### 📖 Documentation

- Add engineering mindset to CLAUDE.md ([65eb8ec5](https://github.com/debuglebowski/slayzone/commit/65eb8ec5))
- **skills:** Slim init doc, add Engineering Mindset ([324bd7bd](https://github.com/debuglebowski/slayzone/commit/324bd7bd))
- **file-editor:** Comment why rename Escape uses capture phase ([712cb523](https://github.com/debuglebowski/slayzone/commit/712cb523))

### 🏡 Chore

- **nix:** Update sources to 0.20.0 ([5571464e](https://github.com/debuglebowski/slayzone/commit/5571464e))
- **website:** Declare js-yaml as explicit dep ([337fcc67](https://github.com/debuglebowski/slayzone/commit/337fcc67))
- Drop broken pnpm -r lint from root lint script ([c751794c](https://github.com/debuglebowski/slayzone/commit/c751794c))

### ✅ Tests

- **e2e:** Chat-mode toggle UI ([dcabbfd7](https://github.com/debuglebowski/slayzone/commit/dcabbfd7))

### ❤️ Contributors

- Debuglebowski
- Ian Thorslund
- Nadim Morhell

## v0.20.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.19.0...v0.20.0)

### 🚀 Enhancements

- **editor:** Split notes line-spacing into Readability + Width ([fb0634b5](https://github.com/debuglebowski/slayzone/commit/fb0634b5))
- **projects:** Lock UX overhaul — full takeover, Re-lock, Apply ([d2bf7b77](https://github.com/debuglebowski/slayzone/commit/d2bf7b77))
- **projects:** Block task creation while locked + lock guard tests ([0cea642d](https://github.com/debuglebowski/slayzone/commit/0cea642d))
- **settings:** Graduate Project Lock from Labs ([8501cb60](https://github.com/debuglebowski/slayzone/commit/8501cb60))

### 🩹 Fixes

- **task:** Refresh asset UI when content changes on disk ([c2b2d875](https://github.com/debuglebowski/slayzone/commit/c2b2d875))
- **ai-config:** Stop losing instructions edits + react to disk changes ([e6428b60](https://github.com/debuglebowski/slayzone/commit/e6428b60))

### 📖 Documentation

- **skills:** Document SLAYZONE_PROJECT_ID + sync slay reference ([296a6f47](https://github.com/debuglebowski/slayzone/commit/296a6f47))

### ❤️ Contributors

- Debuglebowski

## v0.19.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.18.0...v0.19.0)

### 🚀 Enhancements

- **tabs:** Add project-scoped tabs setting & Cmd+Shift+H shortcut ([ff77d342](https://github.com/debuglebowski/slayzone/commit/ff77d342))
- **ai-config:** Force-enable default terminal mode provider ([63bdd09d](https://github.com/debuglebowski/slayzone/commit/63bdd09d))
- **settings:** Add default provider select to Providers tab ([04e550d4](https://github.com/debuglebowski/slayzone/commit/04e550d4))
- **projects:** Project lock — duration, rate limit, schedule ([d9f6071c](https://github.com/debuglebowski/slayzone/commit/d9f6071c))
- **cli:** Add $SLAYZONE_PROJECT_ID env fallback for --project ([3c9cf0be](https://github.com/debuglebowski/slayzone/commit/3c9cf0be))
- **ai-config:** Show stale skill dot in context manager nav ([5bb86899](https://github.com/debuglebowski/slayzone/commit/5bb86899))
- **settings:** Graduate Context Manager + Automations from Labs ([a311950c](https://github.com/debuglebowski/slayzone/commit/a311950c))

### 🩹 Fixes

- **floating-agent:** Disable by default, fix macOS tiling manager compat ([290cfe9b](https://github.com/debuglebowski/slayzone/commit/290cfe9b))
- **cli:** Add WAL pragma to CLI DB connection ([3b2217f2](https://github.com/debuglebowski/slayzone/commit/3b2217f2))
- **projects:** Stretch lock popover inputs to fill width ([ef3bd778](https://github.com/debuglebowski/slayzone/commit/ef3bd778))

### 💅 Refactors

- **settings:** Remove General tab, extract MCP to own tab ([7f48e154](https://github.com/debuglebowski/slayzone/commit/7f48e154))

### 📖 Documentation

- **skills:** Drop --dev flag from marketplace slay skill ([5e0ab24e](https://github.com/debuglebowski/slayzone/commit/5e0ab24e))

### 🏡 Chore

- Ignore .claude/scheduled_tasks.lock ([ce94ae44](https://github.com/debuglebowski/slayzone/commit/ce94ae44))

### ❤️ Contributors

- Debuglebowski

## v0.18.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.17.3...v0.18.0)

### 🚀 Enhancements

- Floating agent panel — auto-detach on window blur ([31a18476](https://github.com/debuglebowski/slayzone/commit/31a18476))
- **task-browser:** Default localhost/IP URLs to http:// ([a2c33f67](https://github.com/debuglebowski/slayzone/commit/a2c33f67))
- **processes:** Add loading spinner to processes panel ([0abd2e46](https://github.com/debuglebowski/slayzone/commit/0abd2e46))
- **website:** Add jellyfish click-to-play octopus video ([353535ed](https://github.com/debuglebowski/slayzone/commit/353535ed))
- **website:** Track jellyfish/logo clicks, logo 2x starts video ([11878633](https://github.com/debuglebowski/slayzone/commit/11878633))
- **palette:** Unify Cmd+K/Cmd+P into one palette ([03c9a01e](https://github.com/debuglebowski/slayzone/commit/03c9a01e))
- **perf:** Add reusable Playwright profiling harness + dev perf fixes ([b609bb10](https://github.com/debuglebowski/slayzone/commit/b609bb10))
- **shortcuts:** Add Cmd+Shift+U shortcut for Update DB button ([d0f98450](https://github.com/debuglebowski/slayzone/commit/d0f98450))
- **ai-config:** Lock bound skills with source banners, sync, unlink ([a3f2e762](https://github.com/debuglebowski/slayzone/commit/a3f2e762))
- **palette:** Fzf-based search with dual-score ranking and match highlighting ([cc952cb4](https://github.com/debuglebowski/slayzone/commit/cc952cb4))
- **ai-config:** Add group-by dropdown for skills list (source/prefix) ([0c581359](https://github.com/debuglebowski/slayzone/commit/0c581359))
- Add caveman, caveman-commit, caveman-review skills ([29871aea](https://github.com/debuglebowski/slayzone/commit/29871aea))
- **editor:** Add markdown split mode with per-file/asset view persistence ([c6b228d2](https://github.com/debuglebowski/slayzone/commit/c6b228d2))
- **cli:** Add commit-and-done skill and --close flag on tasks done ([40d9cfb4](https://github.com/debuglebowski/slayzone/commit/40d9cfb4))
- **search:** Show status and priority pills on task results ([b81b0a43](https://github.com/debuglebowski/slayzone/commit/b81b0a43))
- **shortcuts:** Swap search/terminal/processes defaults ([2185f2c2](https://github.com/debuglebowski/slayzone/commit/2185f2c2))
- **agent-panel:** Add provider dropdown + reset icon button ([fb78fa93](https://github.com/debuglebowski/slayzone/commit/fb78fa93))
- **ai-config:** Flag stale skills in context manager list ([9caffb33](https://github.com/debuglebowski/slayzone/commit/9caffb33))
- **ai-config:** Show stale indicator on skill graph cards ([d95724b4](https://github.com/debuglebowski/slayzone/commit/d95724b4))
- **kanban-card:** Move blocked indicator to bottom row as pill ([8184d33a](https://github.com/debuglebowski/slayzone/commit/8184d33a))
- **ai-config:** Stale skill diff + per-provider sync in editor ([5c0b2f86](https://github.com/debuglebowski/slayzone/commit/5c0b2f86))
- **editor:** Notion-like markdown typography via .mk-doc system ([47e245d5](https://github.com/debuglebowski/slayzone/commit/47e245d5))
- **cli:** Init prints command reference + suggest on error ([2c5c2fa2](https://github.com/debuglebowski/slayzone/commit/2c5c2fa2))
- **shortcuts:** Allow unbinding shortcuts + null-safe types ([d341533c](https://github.com/debuglebowski/slayzone/commit/d341533c))
- **ai-config:** Pull-from-file + path-shared provider grouping ([ecbb03ae](https://github.com/debuglebowski/slayzone/commit/ecbb03ae))
- **shortcuts:** Settings panel → Cmd+J, zen → Cmd+Shift+J ([70a58643](https://github.com/debuglebowski/slayzone/commit/70a58643))
- **ai-config:** Stale-skill dot on context manager tab ([17202b0f](https://github.com/debuglebowski/slayzone/commit/17202b0f))
- **projects:** Custom icon — letters or image ([884132c7](https://github.com/debuglebowski/slayzone/commit/884132c7))
- **floating-agent:** State machine, menu, manual detach, size persistence ([79bfb917](https://github.com/debuglebowski/slayzone/commit/79bfb917))
- **browser:** Hide panel on last tab close, Cmd+T new tab ([#65](https://github.com/debuglebowski/slayzone/pull/65))

### 🩹 Fixes

- **terminal:** Send injected text in single write to prevent whitespace drops ([8d2cfddb](https://github.com/debuglebowski/slayzone/commit/8d2cfddb))
- **cli:** Respect --dev flag in slay tasks open ([0f12c425](https://github.com/debuglebowski/slayzone/commit/0f12c425))
- **editor:** Fix dead prose selector breaking dark mode text colors ([997628a1](https://github.com/debuglebowski/slayzone/commit/997628a1))
- **cli:** Surface silent HTTP failures in notifyApp + tasks done --close ([8a04c760](https://github.com/debuglebowski/slayzone/commit/8a04c760))
- **ui:** Align context-menu rows via CSS subgrid ([e159a667](https://github.com/debuglebowski/slayzone/commit/e159a667))
- **website:** Restore hero-logo-wrap div ([074cb3e7](https://github.com/debuglebowski/slayzone/commit/074cb3e7))
- **website:** Anchor octopus canvas to logo wrap ([9fe4b2b2](https://github.com/debuglebowski/slayzone/commit/9fe4b2b2))
- **website:** Hide static octopus when dance video plays ([56b5700d](https://github.com/debuglebowski/slayzone/commit/56b5700d))
- **website:** Restore jellyfish click-to-play trigger ([3b573ad1](https://github.com/debuglebowski/slayzone/commit/3b573ad1))
- **website:** Bootstrap hero demo animation loop ([6ad1bd3c](https://github.com/debuglebowski/slayzone/commit/6ad1bd3c))
- **dev:** Remove broken Vite warmup block ([3eb7e180](https://github.com/debuglebowski/slayzone/commit/3eb7e180))

### 💅 Refactors

- **palette:** Unify search shortcut to Cmd+P, remove panel-quick-open ([1bde2129](https://github.com/debuglebowski/slayzone/commit/1bde2129))
- **website:** Migrate legacy HTML to native Astro components ([a2323866](https://github.com/debuglebowski/slayzone/commit/a2323866))
- **shortcuts:** Rebind terminal to Cmd+K, fix E2E selectors and search refs ([7c6c0a1c](https://github.com/debuglebowski/slayzone/commit/7c6c0a1c))
- **terminal:** Drop redundant reset button from main tab header ([17b566ff](https://github.com/debuglebowski/slayzone/commit/17b566ff))
- **ai-config:** Rename global → computer/library ([ab3cadf1](https://github.com/debuglebowski/slayzone/commit/ab3cadf1))
- **browser:** Dedicate Cmd+T to new browser tab ([090e1d0f](https://github.com/debuglebowski/slayzone/commit/090e1d0f))

### 📖 Documentation

- **claude:** Default to caveman ultra, trim stale monorepo sections ([9a5a4ddb](https://github.com/debuglebowski/slayzone/commit/9a5a4ddb))
- **comparison:** Track Vibeyard competitor ([45c8d1ec](https://github.com/debuglebowski/slayzone/commit/45c8d1ec))
- Sync AGENTS.md context + slay skill refs ([1f0a0dfb](https://github.com/debuglebowski/slayzone/commit/1f0a0dfb))

### 🏡 Chore

- **nix:** Update sources to 0.17.3 ([ca1a3c18](https://github.com/debuglebowski/slayzone/commit/ca1a3c18))
- **marketplace:** Swap default skill registries ([8f434f01](https://github.com/debuglebowski/slayzone/commit/8f434f01))
- Add perf profiling reports, gitignore cpuprofile/json artifacts ([9f214a8c](https://github.com/debuglebowski/slayzone/commit/9f214a8c))

### ❤️ Contributors

- Debuglebowski
- Ian Thorslund
- Robert Sinke

## v0.17.3

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.17.2...v0.17.3)

### 🚀 Enhancements

- **settings:** Add duplicate provider button to AI providers tab ([de6d2d01](https://github.com/debuglebowski/slayzone/commit/de6d2d01))
- **ai-config:** Add/remove library & project actions on marketplace cards ([563f2ae2](https://github.com/debuglebowski/slayzone/commit/563f2ae2))

### 🩹 Fixes

- **ai-config:** Uniform skill graph edge rendering + fix spurious back-edges ([98e4f7e1](https://github.com/debuglebowski/slayzone/commit/98e4f7e1))

### 🏡 Chore

- **nix:** Update sources to 0.17.2 ([77b9af7c](https://github.com/debuglebowski/slayzone/commit/77b9af7c))
- Reorder slay skill frontmatter ([ab2a0f30](https://github.com/debuglebowski/slayzone/commit/ab2a0f30))

### ❤️ Contributors

- Debuglebowski

## v0.17.2

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.17.1...v0.17.2)

### 🚀 Enhancements

- **cli:** Add --permanent flag to slay tasks update ([25dd1618](https://github.com/debuglebowski/slayzone/commit/25dd1618))

### 🩹 Fixes

- **ai-config:** Use single-quoted 'now' in datetime() to fix boot crash ([baace644](https://github.com/debuglebowski/slayzone/commit/baace644))
- **ai-config:** Move handleDeleteEdge above buildGraph to fix TDZ crash ([704fdc58](https://github.com/debuglebowski/slayzone/commit/704fdc58))
- **leaderboard:** Surface OAuth callback errors instead of swallowing ([9e50f00b](https://github.com/debuglebowski/slayzone/commit/9e50f00b))

### 🏡 Chore

- **nix:** Update sources to 0.17.0 ([5860113d](https://github.com/debuglebowski/slayzone/commit/5860113d))
- Add --permanent to slay-auto-title local skill ([b43edb73](https://github.com/debuglebowski/slayzone/commit/b43edb73))

### ❤️ Contributors

- Debuglebowski

## v0.17.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.17.0...v0.17.1)

### 🚀 Enhancements

- **cli:** Add --permanent flag to slay tasks update ([65f381f7](https://github.com/debuglebowski/slayzone/commit/65f381f7))

### 🩹 Fixes

- **ai-config:** Move handleDeleteEdge above buildGraph to fix TDZ crash ([dd738aeb](https://github.com/debuglebowski/slayzone/commit/dd738aeb))
- **leaderboard:** Surface OAuth callback errors instead of swallowing ([14c66c61](https://github.com/debuglebowski/slayzone/commit/14c66c61))

### 🏡 Chore

- Allow tag management in release-monitor-ci skill ([f229c150](https://github.com/debuglebowski/slayzone/commit/f229c150))
- Add --permanent to slay-auto-title local skill ([1a68ea55](https://github.com/debuglebowski/slayzone/commit/1a68ea55))

### ❤️ Contributors

- Debuglebowski

## v0.17.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.16.0...v0.17.0)

### 🚀 Enhancements

- **task:** Reorganize assets panel layout + add download ([d808955b](https://github.com/debuglebowski/slayzone/commit/d808955b))
- Add full bordered rounded tables to markdown preview + editor ([60b92474](https://github.com/debuglebowski/slayzone/commit/60b92474))
- **task:** Sort assets and folders alphabetically in assets panel ([c4256899](https://github.com/debuglebowski/slayzone/commit/c4256899))
- Include context manager in Ctrl+Tab cycling ([a3e1dbaf](https://github.com/debuglebowski/slayzone/commit/a3e1dbaf))
- Add persistent agent side panel with full-height layout ([086dbf49](https://github.com/debuglebowski/slayzone/commit/086dbf49))
- **task:** Add standalone blocked state with split button UI ([d30df207](https://github.com/debuglebowski/slayzone/commit/d30df207))
- Remap shortcuts — attention→Ctrl+., assets→Cmd+Shift+A ([3dd23854](https://github.com/debuglebowski/slayzone/commit/3dd23854))
- **tabs:** Double-click task tab to rename inline ([f532ed12](https://github.com/debuglebowski/slayzone/commit/f532ed12))
- **themes:** Add surface3 token and shift surface scale ([2c0b1070](https://github.com/debuglebowski/slayzone/commit/2c0b1070))
- **ui:** Add status icons to metadata sidebar dropdown ([af4fde0b](https://github.com/debuglebowski/slayzone/commit/af4fde0b))
- **tasks:** Show keyboard shortcut hints in task context menu ([e6353683](https://github.com/debuglebowski/slayzone/commit/e6353683))
- **tasks:** Add Blocked and Blocked by items to kanban context menu ([74377918](https://github.com/debuglebowski/slayzone/commit/74377918))
- **cli:** Add blocking commands to slay CLI ([d1fe6515](https://github.com/debuglebowski/slayzone/commit/d1fe6515))
- **ai-config:** Add skill preview dialog, remove tags and category filter ([b67f075c](https://github.com/debuglebowski/slayzone/commit/b67f075c))
- **ai-config:** Split builtin slay skill into 9 domain-specific skills with rich docs ([dbb06adf](https://github.com/debuglebowski/slayzone/commit/dbb06adf))
- **task:** Persist active asset selection across task switches ([db865d56](https://github.com/debuglebowski/slayzone/commit/db865d56))
- **ai-config:** Replace tags with category grouping, add slay-context skill ([23a3152a](https://github.com/debuglebowski/slayzone/commit/23a3152a))
- **task:** Add download-as-PDF for text-based assets ([598dec9c](https://github.com/debuglebowski/slayzone/commit/598dec9c))
- **tasks:** Extract BlockerDialog, add B/Shift+B keyboard shortcuts ([5baf5d20](https://github.com/debuglebowski/slayzone/commit/5baf5d20))
- **task:** Add PNG, HTML, and ZIP asset downloads ([91d383ba](https://github.com/debuglebowski/slayzone/commit/91d383ba))
- **ai-config:** Add slay-auto-title skill, auto-update installed builtins ([7aff0d6d](https://github.com/debuglebowski/slayzone/commit/7aff0d6d))
- **editor:** Add icons, focus, and no-outline to inline create inputs ([5fcd5332](https://github.com/debuglebowski/slayzone/commit/5fcd5332))
- **settings:** Apply editor appearance settings to markdown assets ([ed1c96d3](https://github.com/debuglebowski/slayzone/commit/ed1c96d3))
- **terminal:** Add slay CLI nudge banner for unconfigured projects ([948ee61f](https://github.com/debuglebowski/slayzone/commit/948ee61f))
- **editor:** Add syntax highlighting for Go, YAML, SQL, TOML, HCL ([#64](https://github.com/debuglebowski/slayzone/pull/64))
- **cli:** Add slay tasks assets download + MCP export endpoints ([38da1e8e](https://github.com/debuglebowski/slayzone/commit/38da1e8e))
- **ai-config:** Sort all context manager lists alphabetically ([5bc01d63](https://github.com/debuglebowski/slayzone/commit/5bc01d63))
- **browser:** Search Google for non-URL input in address bar ([e11afe35](https://github.com/debuglebowski/slayzone/commit/e11afe35))
- **tabs:** Add tooltips to Home and Context Manager tabs ([7dd5062c](https://github.com/debuglebowski/slayzone/commit/7dd5062c))
- **editor:** Add git status letter badges and italic ignored files in filetree ([740d9196](https://github.com/debuglebowski/slayzone/commit/740d9196))
- **usage:** Sort usage bars alphabetically in header and popup ([e71ea961](https://github.com/debuglebowski/slayzone/commit/e71ea961))
- **cli:** Project-scoped skill init with disk file writing ([f417545d](https://github.com/debuglebowski/slayzone/commit/f417545d))
- **marketplace:** Sync skill files to disk on install ([569cd5e9](https://github.com/debuglebowski/slayzone/commit/569cd5e9))
- **terminal:** Rewrite slay nudge banner copy and layout ([080b3d7c](https://github.com/debuglebowski/slayzone/commit/080b3d7c))

### 🩹 Fixes

- **terminal:** Focus new pane after split ([190cda17](https://github.com/debuglebowski/slayzone/commit/190cda17))
- **terminal:** Send Meta-b/f for Option+Arrow word nav on macOS ([7eb44dc4](https://github.com/debuglebowski/slayzone/commit/7eb44dc4))
- **usage:** Add User-Agent header to OAuth usage fetch + fix first-429 backoff ([8cd90885](https://github.com/debuglebowski/slayzone/commit/8cd90885))
- **terminal:** Restore spawn-helper execute bit and add cwd validation ([023e3966](https://github.com/debuglebowski/slayzone/commit/023e3966))
- **tabs:** Deactivate task tab highlight when context manager is open ([6827ca63](https://github.com/debuglebowski/slayzone/commit/6827ca63))
- **ai-config:** Marketplace drill-in showing all skills due to stale ensureFresh closure ([e4a5e646](https://github.com/debuglebowski/slayzone/commit/e4a5e646))
- **usage:** Invalidate cache on account switch to prevent stale cross-account data ([f62d4919](https://github.com/debuglebowski/slayzone/commit/f62d4919))
- **ai-config:** Fix syntax errors in skill-marketplace-registry template literal ([31f7538e](https://github.com/debuglebowski/slayzone/commit/31f7538e))
- Merge duplicate style attributes on explode-mode container ([612111a8](https://github.com/debuglebowski/slayzone/commit/612111a8))
- **editor:** Align text indentation across bullet, ordered, and task lists ([#61](https://github.com/debuglebowski/slayzone/pull/61))
- **task:** Use preload API for asset panel file drop ([beb95e81](https://github.com/debuglebowski/slayzone/commit/beb95e81))
- **terminal:** Support Cmd+Click file links on wrapped lines ([90a2d609](https://github.com/debuglebowski/slayzone/commit/90a2d609))
- **editor:** Clean up list CSS after indentation unification ([0ec70bb0](https://github.com/debuglebowski/slayzone/commit/0ec70bb0))
- **editor:** Fix compact line spacing not working with Milkdown ([#63](https://github.com/debuglebowski/slayzone/pull/63))
- **editor:** Clean up duplicate ProseMirror task list CSS ([5b688600](https://github.com/debuglebowski/slayzone/commit/5b688600))
- **terminal:** Recheck slay config on nudge dialog close instead of Done button ([24493aa3](https://github.com/debuglebowski/slayzone/commit/24493aa3))
- **ui:** Restore dialog max-width cap, remove leftover responsive prefixes ([3a4aff4d](https://github.com/debuglebowski/slayzone/commit/3a4aff4d))
- **terminal:** Detect bare filenames in parens as clickable links ([852a2f54](https://github.com/debuglebowski/slayzone/commit/852a2f54))
- **worktrees:** Stale PR check status badge — refresh button, parser, adaptive poll ([4208510e](https://github.com/debuglebowski/slayzone/commit/4208510e))
- **editor:** Markdown editor fills full panel height with focus support ([99186d4a](https://github.com/debuglebowski/slayzone/commit/99186d4a))
- **terminal:** Keep focus when dragging image into terminal ([a604e5b1](https://github.com/debuglebowski/slayzone/commit/a604e5b1))

### 💅 Refactors

- **ui:** Add variant prop to PanelToggle for contrast control ([db24a333](https://github.com/debuglebowski/slayzone/commit/db24a333))
- **ui:** Redesign layout with inset card panels and surface tokens ([8dbcfab0](https://github.com/debuglebowski/slayzone/commit/8dbcfab0))
- **ui:** Unify side panel resize handles with ResizeHandle component ([c6086569](https://github.com/debuglebowski/slayzone/commit/c6086569))
- **ui:** Migrate components to new surface token scale ([c44920ce](https://github.com/debuglebowski/slayzone/commit/c44920ce))
- **ui:** Tune light mode surface scale to 0.92/0.95/0.97/1.0 ([322c89bf](https://github.com/debuglebowski/slayzone/commit/322c89bf))
- **ui:** Widen skill preview dialog, remove responsive breakpoints from Dialog ([1e210112](https://github.com/debuglebowski/slayzone/commit/1e210112))
- **ai-config:** Rename Slay CLI to Slay, move to top of marketplace ([57112acb](https://github.com/debuglebowski/slayzone/commit/57112acb))
- **ai-config:** Use bg-surface-3 for consistent card/panel surfaces ([401d56a0](https://github.com/debuglebowski/slayzone/commit/401d56a0))
- **task:** Restructure download menu into Download + Download as submenu ([3e335ce9](https://github.com/debuglebowski/slayzone/commit/3e335ce9))
- Remove project color tint background from main area ([b92334eb](https://github.com/debuglebowski/slayzone/commit/b92334eb))
- **task:** Extract asset export into shared module ([6dafb49e](https://github.com/debuglebowski/slayzone/commit/6dafb49e))
- **cli:** Replace slay init skill with slay init skills bulk install ([3209e978](https://github.com/debuglebowski/slayzone/commit/3209e978))

### 📖 Documentation

- **cli:** Sync slay skill reference with source ([65a491bc](https://github.com/debuglebowski/slayzone/commit/65a491bc))
- **slay:** Expand SKILL.md command reference with descriptions ([daa4189f](https://github.com/debuglebowski/slayzone/commit/daa4189f))

### 🏡 Chore

- **nix:** Update sources to 0.16.0 ([78d3e009](https://github.com/debuglebowski/slayzone/commit/78d3e009))
- Add missing slay-projects skill file ([234229d2](https://github.com/debuglebowski/slayzone/commit/234229d2))

### ❤️ Contributors

- Debuglebowski
- Stefan Farestam

## v0.16.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.15.0...v0.16.0)

### 🚀 Enhancements

- **task:** Add asset folders with context menus, inline editing, and E2E tests ([3ee314dc](https://github.com/debuglebowski/slayzone/commit/3ee314dc))
- **task:** Add asset search — local find bar and global search panel ([74b703b3](https://github.com/debuglebowski/slayzone/commit/74b703b3))
- **task:** Restyle asset sidebar items as cards ([c5ae8afa](https://github.com/debuglebowski/slayzone/commit/c5ae8afa))
- **task:** Auto-refresh asset content on CLI updates ([84c75ac0](https://github.com/debuglebowski/slayzone/commit/84c75ac0))
- **cli:** Add `slay tasks assets mvdir` command to move folders ([59b0f966](https://github.com/debuglebowski/slayzone/commit/59b0f966))
- **ai-config:** Auto-reconcile on-disk skills to DB, remove unmanaged concept ([cf410e03](https://github.com/debuglebowski/slayzone/commit/cf410e03))
- **task:** Style asset folder rows as cards matching asset items ([241bc3c6](https://github.com/debuglebowski/slayzone/commit/241bc3c6))
- **cli:** Add sync-slay-skill to regenerate CLI reference from source ([9f490f80](https://github.com/debuglebowski/slayzone/commit/9f490f80))

### 🩹 Fixes

- **projects:** Lock sidebar project drag to vertical axis ([8d000248](https://github.com/debuglebowski/slayzone/commit/8d000248))
- **ai-config:** Load on-disk skills in context manager project view ([0c64c06e](https://github.com/debuglebowski/slayzone/commit/0c64c06e))
- **task:** Prevent create-task form reset on background data refresh ([5bf91051](https://github.com/debuglebowski/slayzone/commit/5bf91051))
- **file-editor:** Add taskListPlugin to MarkdownFileEditor for checkbox rendering ([459d488b](https://github.com/debuglebowski/slayzone/commit/459d488b))
- **ai-config:** Show dependency direction arrows on skill graph edges ([0ec6837a](https://github.com/debuglebowski/slayzone/commit/0ec6837a))

### 📖 Documentation

- **cli:** Add slay CLI skill and SlayZone environment awareness ([665fe839](https://github.com/debuglebowski/slayzone/commit/665fe839))
- **slay:** Require --dev flag in slay CLI skill ([f94b4ec5](https://github.com/debuglebowski/slayzone/commit/f94b4ec5))
- **slay:** Add asset folder commands to skill reference ([7f0155bf](https://github.com/debuglebowski/slayzone/commit/7f0155bf))
- **slay:** Sync skill reference with CLI source — add missing options and folder commands ([ed817e23](https://github.com/debuglebowski/slayzone/commit/ed817e23))
- Sync AGENTS.md with current architecture ([eee633a6](https://github.com/debuglebowski/slayzone/commit/eee633a6))

### 🏡 Chore

- Rename dev:oauth → dev:protocol ([37ef2db2](https://github.com/debuglebowski/slayzone/commit/37ef2db2))

### ❤️ Contributors

- Debuglebowski

## v0.15.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.14.0...v0.15.0)

### 🚀 Enhancements

- **projects:** Add Tasks category to project settings nav ([b7c61e77](https://github.com/debuglebowski/slayzone/commit/b7c61e77))
- **terminal:** Add --wait to pty submit for AI mode input timing ([76e3f783](https://github.com/debuglebowski/slayzone/commit/76e3f783))
- **projects:** Auto-move tasks on terminal state change ([724a4863](https://github.com/debuglebowski/slayzone/commit/724a4863))
- **task:** Add task assets system — types, handlers, file storage ([30cb9a39](https://github.com/debuglebowski/slayzone/commit/30cb9a39))
- **task:** Add assets panel UI with multi-format rendering ([c51a5ea9](https://github.com/debuglebowski/slayzone/commit/c51a5ea9))
- **editor:** Asset link chips and @-mention picker in milkdown ([db94226f](https://github.com/debuglebowski/slayzone/commit/db94226f))
- **cli:** Add asset CRUD subcommands ([c0867db8](https://github.com/debuglebowski/slayzone/commit/c0867db8))
- **cli:** Add --append-description flag and asset link hints ([b70bad8d](https://github.com/debuglebowski/slayzone/commit/b70bad8d))

### 🩹 Fixes

- **terminal:** Ignore errors when killing PTY on Windows ([2e942d11](https://github.com/debuglebowski/slayzone/commit/2e942d11))
- **usage-analytics:** Use local timezone for daily usage grouping ([bd8aa89d](https://github.com/debuglebowski/slayzone/commit/bd8aa89d))
- **ui:** Remove collapsible animation classes ([ecd7ce39](https://github.com/debuglebowski/slayzone/commit/ecd7ce39))
- **terminal:** Disable cursor blink ([9a797f32](https://github.com/debuglebowski/slayzone/commit/9a797f32))

### 🏡 Chore

- **nix:** Update sources to 0.14.0 ([487cbb2c](https://github.com/debuglebowski/slayzone/commit/487cbb2c))
- Remove stale tiptap references, replace with milkdown ([be7841bb](https://github.com/debuglebowski/slayzone/commit/be7841bb))

### ❤️ Contributors

- Debuglebowski
- Kdrapel ([@kdrapel](https://github.com/kdrapel))

## v0.14.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.13.0...v0.14.0)

### 🚀 Enhancements

- **cli:** Sync CLI version with app version at build time ([1400e237](https://github.com/debuglebowski/slayzone/commit/1400e237))
- **task:** Add blocker search and status icons ([a6a11a0b](https://github.com/debuglebowski/slayzone/commit/a6a11a0b))
- **editor:** Set caret + focus at search hit location when clicking results ([b10558d1](https://github.com/debuglebowski/slayzone/commit/b10558d1))
- **cli:** Warn when --dev flag targets different DB than running app ([87d12ace](https://github.com/debuglebowski/slayzone/commit/87d12ace))
- **task-browser:** Add Cmd+F find-in-page to browser panels ([d472c1c1](https://github.com/debuglebowski/slayzone/commit/d472c1c1))
- **cli:** Elevate install with OS-native auth on EACCES ([887758dc](https://github.com/debuglebowski/slayzone/commit/887758dc))
- **terminal:** Add copy session ID to context menu and dropdown menu ([cabe404d](https://github.com/debuglebowski/slayzone/commit/cabe404d))
- **terminal:** Add copy session ID to context menu and dropdown menu" ([825c8e33](https://github.com/debuglebowski/slayzone/commit/825c8e33))
- **terminal:** Add copy conversation ID to dropdown menu ([bc74ee6e](https://github.com/debuglebowski/slayzone/commit/bc74ee6e))
- **browser:** Create tasks from browser links ([781d11b0](https://github.com/debuglebowski/slayzone/commit/781d11b0))
- **leaderboard:** Add manual sync stats button ([caad0fcc](https://github.com/debuglebowski/slayzone/commit/caad0fcc))
- **ui:** Replace Sparkles with BookOpen icon for context manager ([83db9e35](https://github.com/debuglebowski/slayzone/commit/83db9e35))
- **shortcuts:** Add priority-based keyboard shortcut system ([2a640270](https://github.com/debuglebowski/slayzone/commit/2a640270))
- **terminal:** Add session resume and adapter improvements ([a989a27e](https://github.com/debuglebowski/slayzone/commit/a989a27e))
- **panels:** Add web panel CRUD with CLI commands ([bd976b69](https://github.com/debuglebowski/slayzone/commit/bd976b69))
- **ai-config:** Add skill dependency graph visualization ([71e539b5](https://github.com/debuglebowski/slayzone/commit/71e539b5))
- **ui:** Add context manager tab to home panel ([1c0caf3a](https://github.com/debuglebowski/slayzone/commit/1c0caf3a))
- **ai-config:** Redesign context manager with 3-level navigation ([cbe092d9](https://github.com/debuglebowski/slayzone/commit/cbe092d9))
- **e2e:** Add parallel runner, fixture helpers, globstar support ([7a01cb71](https://github.com/debuglebowski/slayzone/commit/7a01cb71))
- **task-browser:** Scope URL import to current project ([0b9349e2](https://github.com/debuglebowski/slayzone/commit/0b9349e2))
- **ai-config:** Expand provider registry with cursor, agents, mcp configs ([a86cb077](https://github.com/debuglebowski/slayzone/commit/a86cb077))
- **ai-config:** Add zustand store and global files view ([4732c30f](https://github.com/debuglebowski/slayzone/commit/4732c30f))
- **ai-config:** Rework instructions, skills, and MCP panels ([67c48070](https://github.com/debuglebowski/slayzone/commit/67c48070))

### 🩹 Fixes

- **cli:** Don't show install dialog when CLI is already installed ([b182ac9d](https://github.com/debuglebowski/slayzone/commit/b182ac9d))
- **task:** Keep blocker search in add popover only ([0deea3fe](https://github.com/debuglebowski/slayzone/commit/0deea3fe))
- **ai-config:** Sync frontmatter to all providers, not just claude ([678683ed](https://github.com/debuglebowski/slayzone/commit/678683ed))
- **app:** Keep browser views aligned during app zoom ([646f1027](https://github.com/debuglebowski/slayzone/commit/646f1027))
- **e2e:** Restore PTY handlers after mock specs, fix integration tests ([07762ad5](https://github.com/debuglebowski/slayzone/commit/07762ad5))
- **ai-config:** Restore context manager entry points in tab bar and home panel ([3c0df883](https://github.com/debuglebowski/slayzone/commit/3c0df883))
- **terminal:** Per-adapter startup timeout, increase Gemini to 20s ([c08c0c12](https://github.com/debuglebowski/slayzone/commit/c08c0c12))
- **task-browser:** Fix URL input update on history navigation ([bb33a7c9](https://github.com/debuglebowski/slayzone/commit/bb33a7c9))

### 💅 Refactors

- **ai-config:** Remove context manager from global and project settings menus ([810e5162](https://github.com/debuglebowski/slayzone/commit/810e5162))
- **ai-config:** Replace level tabs with collapsible sidebar sections ([7e401894](https://github.com/debuglebowski/slayzone/commit/7e401894))
- **e2e:** Reorganize flat test files into subdirectories ([bf975b88](https://github.com/debuglebowski/slayzone/commit/bf975b88))
- **ai-config:** Unified split-pane instructions with variant references ([8180da07](https://github.com/debuglebowski/slayzone/commit/8180da07))
- **e2e:** Rebalance groups to 4 dirs, skip GPU/CLI-contention flakes ([a4554c1f](https://github.com/debuglebowski/slayzone/commit/a4554c1f))
- **tabs:** Move context manager tab to right of home tab ([67ee0a0c](https://github.com/debuglebowski/slayzone/commit/67ee0a0c))

### 📖 Documentation

- Normalize AGENTS.md markdown formatting ([fb36ebaf](https://github.com/debuglebowski/slayzone/commit/fb36ebaf))

### 🏡 Chore

- Add frontmatter to skills, remove evaluate-competitor, update release ([151e498c](https://github.com/debuglebowski/slayzone/commit/151e498c))
- Remove Gemini skills, consolidate agent docs ([cf26cee9](https://github.com/debuglebowski/slayzone/commit/cf26cee9))
- Misc cleanups, type fixes, and perf data updates ([0cb3fc47](https://github.com/debuglebowski/slayzone/commit/0cb3fc47))
- Update perf data ([8a9d7564](https://github.com/debuglebowski/slayzone/commit/8a9d7564))
- Replace TEST_STATUS_REPORT with E2E-REPORT ([fbb24513](https://github.com/debuglebowski/slayzone/commit/fbb24513))
- Fix truncated LICENSE, add license field to package.json ([0ccb23ee](https://github.com/debuglebowski/slayzone/commit/0ccb23ee))
- Update performance profiling data ([ce74172c](https://github.com/debuglebowski/slayzone/commit/ce74172c))
- Update performance profiling data ([4aa096b9](https://github.com/debuglebowski/slayzone/commit/4aa096b9))

### ✅ Tests

- **task:** Align stale UI expectations ([e2065d8a](https://github.com/debuglebowski/slayzone/commit/e2065d8a))
- **e2e:** Add session and provider config test suites ([e590f356](https://github.com/debuglebowski/slayzone/commit/e590f356))
- **e2e:** Update existing tests and fixtures ([21a3ba6c](https://github.com/debuglebowski/slayzone/commit/21a3ba6c))
- **e2e:** Extract browser panel helpers in protocol blocking spec ([1744d7e7](https://github.com/debuglebowski/slayzone/commit/1744d7e7))
- **e2e:** Update specs and fixtures for stability ([2c487081](https://github.com/debuglebowski/slayzone/commit/2c487081))
- **e2e:** Skip codex resize test, document gray prompt box limitation ([34e920ff](https://github.com/debuglebowski/slayzone/commit/34e920ff))

### ❤️ Contributors

- Debuglebowski

## v0.13.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.12.0...v0.13.0)

### 🚀 Enhancements

- **notifications:** Add collapsible sections to notification panel ([bc120db8](https://github.com/debuglebowski/slayzone/commit/bc120db8))
- **automations:** Add Pencil icon to Edit menu item ([efb9761f](https://github.com/debuglebowski/slayzone/commit/efb9761f))
- **cli:** Add --external-id dedup to tasks create/subtask-add ([ceb92063](https://github.com/debuglebowski/slayzone/commit/ceb92063))
- **automations:** Improve cron schedule UX with syntax hint and presets ([ba566a64](https://github.com/debuglebowski/slayzone/commit/ba566a64))
- **terminal:** Add copy history to terminal menu ([9ec831d7](https://github.com/debuglebowski/slayzone/commit/9ec831d7))
- **cli:** Add tags, templates, automations, due dates, project update commands ([671a6743](https://github.com/debuglebowski/slayzone/commit/671a6743))
- **history:** Add activity_events domain and schema ([cd605d91](https://github.com/debuglebowski/slayzone/commit/cd605d91))
- **history:** Record activity events for tasks, tags, automations ([34f163ec](https://github.com/debuglebowski/slayzone/commit/34f163ec))
- **task:** Add history and settings panels ([7ec9b85e](https://github.com/debuglebowski/slayzone/commit/7ec9b85e))
- **automations:** Wire up Cmd+Y shortcut for automations panel ([e6cc1bdd](https://github.com/debuglebowski/slayzone/commit/e6cc1bdd))
- **cli:** Add `slay panels` command for creating web panel definitions ([4af2913a](https://github.com/debuglebowski/slayzone/commit/4af2913a))
- **onboarding:** Add CLI install step ([13e45247](https://github.com/debuglebowski/slayzone/commit/13e45247))
- **cli:** Add post-onboarding CLI install dialog ([1f53a455](https://github.com/debuglebowski/slayzone/commit/1f53a455))

### 🩹 Fixes

- **terminal:** Fall back to default flags when task has no per-task flags ([c7066034](https://github.com/debuglebowski/slayzone/commit/c7066034))
- **task:** Sync local state when applying template to temporary task ([aa8b8126](https://github.com/debuglebowski/slayzone/commit/aa8b8126))
- **task:** Allow resetting due date via X button ([7eb41eb5](https://github.com/debuglebowski/slayzone/commit/7eb41eb5))
- **notifications:** Add aria-expanded to collapsible group headers ([622245ef](https://github.com/debuglebowski/slayzone/commit/622245ef))
- **task:** Hide sibling sections when description is expanded to full height ([#53](https://github.com/debuglebowski/slayzone/pull/53))
- **task:** Preserve sub-tasks accordion state across description expand toggle ([13e37e55](https://github.com/debuglebowski/slayzone/commit/13e37e55))
- **automations:** Add missing deps that broke CI typecheck ([492fc168](https://github.com/debuglebowski/slayzone/commit/492fc168))
- **notifications:** Group tasks by label instead of status ID ([38b726a4](https://github.com/debuglebowski/slayzone/commit/38b726a4))
- **task:** Prevent "Task not found" flash for subtasks during race window ([9e7331e5](https://github.com/debuglebowski/slayzone/commit/9e7331e5))
- **editor:** Add checkbox rendering for Milkdown GFM task lists ([#58](https://github.com/debuglebowski/slayzone/pull/58))
- **terminal:** Skip usage fetch for disabled built-in providers ([#55](https://github.com/debuglebowski/slayzone/pull/55))
- **editor:** Improve task list checkbox plugin and heading margins ([0332fc5c](https://github.com/debuglebowski/slayzone/commit/0332fc5c))
- **editor:** Fill description card with editor and set milkdown height ([93fadc0b](https://github.com/debuglebowski/slayzone/commit/93fadc0b))

### 💅 Refactors

- **task:** Template button → icon after Turn into task ([32e6db06](https://github.com/debuglebowski/slayzone/commit/32e6db06))
- **task:** Remove automations panel from task view ([703010b1](https://github.com/debuglebowski/slayzone/commit/703010b1))
- **tasks:** Move due date to bottom-right of kanban card with ring ([61f42f19](https://github.com/debuglebowski/slayzone/commit/61f42f19))
- **automations:** Simplify automation card to single-row layout with timeline ([a519e64a](https://github.com/debuglebowski/slayzone/commit/a519e64a))
- **task:** Wrap metadata in collapsible Details section ([e5810027](https://github.com/debuglebowski/slayzone/commit/e5810027))
- **task:** Restyle Details header as card with gap ([700347f0](https://github.com/debuglebowski/slayzone/commit/700347f0))
- **task:** Only show Details card in full-height description mode ([c289abbe](https://github.com/debuglebowski/slayzone/commit/c289abbe))

### 🏡 Chore

- **nix:** Update sources to 0.12.0 ([72d87e67](https://github.com/debuglebowski/slayzone/commit/72d87e67))
- Update skill definitions ([cc6cde54](https://github.com/debuglebowski/slayzone/commit/cc6cde54))

### ✅ Tests

- **task:** Add template handler contract tests ([eb8e3031](https://github.com/debuglebowski/slayzone/commit/eb8e3031))

### ❤️ Contributors

- Debuglebowski
- Stefan Farestam
- Sfarestam

## v0.12.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.11.0...v0.12.0)

### 🚀 Enhancements

- **projects:** Enable folder creation in directory picker dialogs ([6066ff54](https://github.com/debuglebowski/slayzone/commit/6066ff54))
- **task:** Add custom working directory and sidebar layout improvements ([202e976a](https://github.com/debuglebowski/slayzone/commit/202e976a))
- **tags:** Project-scoped tags, card display, create/edit dialog, ordering ([51c6dbc5](https://github.com/debuglebowski/slayzone/commit/51c6dbc5))
- **tags:** Preset color swatches, text_color column, edit dialog fix ([5972e9a0](https://github.com/debuglebowski/slayzone/commit/5972e9a0))
- **tags:** Card layout redesign, grouped tag dots, responsive overflow ([307bd6bd](https://github.com/debuglebowski/slayzone/commit/307bd6bd))
- **file-editor:** Milkdown WYSIWYG for markdown files ([d5bdf3ee](https://github.com/debuglebowski/slayzone/commit/d5bdf3ee))
- **settings:** Appearance tab card layout, setting tooltips, tooltip width fix ([e085863e](https://github.com/debuglebowski/slayzone/commit/e085863e))
- **cards:** Linear-style priority icons, interactive card popovers, shared TagSelector ([dcb72f4e](https://github.com/debuglebowski/slayzone/commit/dcb72f4e))
- **tasks:** Tag editing in context menu, red lightning prio icon ([ba60e27f](https://github.com/debuglebowski/slayzone/commit/ba60e27f))
- **editor:** Unified content theme system for terminal + editors ([290681c4](https://github.com/debuglebowski/slayzone/commit/290681c4))
- **leaderboard:** Background stats sync every 12 hours ([95db2ca6](https://github.com/debuglebowski/slayzone/commit/95db2ca6))
- **task:** Project-scoped task templates ([1396e96f](https://github.com/debuglebowski/slayzone/commit/1396e96f))
- **terminal:** Loop command — repeat prompt until acceptance criteria met ([fe79da91](https://github.com/debuglebowski/slayzone/commit/fe79da91))
- **cli:** Resolve --status by label or slug, not just exact ID ([19159f69](https://github.com/debuglebowski/slayzone/commit/19159f69))
- **file-editor:** Add file tree power features — multi-select, copy/paste, keyboard nav, symlinks ([a127dd94](https://github.com/debuglebowski/slayzone/commit/a127dd94))
- **file-editor:** Git status colors + compact folders in file tree ([2d708190](https://github.com/debuglebowski/slayzone/commit/2d708190))
- **task:** Apply task templates to temporary tasks ([5bf7ed0f](https://github.com/debuglebowski/slayzone/commit/5bf7ed0f))
- **task:** Snooze tasks — hide from board until a future time ([815f7bdc](https://github.com/debuglebowski/slayzone/commit/815f7bdc))
- **task:** Snooze UX — icons, more presets, custom dialog ([bee12ebb](https://github.com/debuglebowski/slayzone/commit/bee12ebb))
- **tasks:** Blocked & snoozed virtual kanban columns ([6c6d5b64](https://github.com/debuglebowski/slayzone/commit/6c6d5b64))
- **task-terminals:** Right-click context menu for terminal panes ([e03afbf7](https://github.com/debuglebowski/slayzone/commit/e03afbf7))
- **editor:** Migrate task description editor from TipTap to Milkdown ([685761a0](https://github.com/debuglebowski/slayzone/commit/685761a0))
- **cli:** Add `slay init` command for agent configuration templates ([e618faa7](https://github.com/debuglebowski/slayzone/commit/e618faa7))
- **automations:** Add beta pill to panel header ([d2d4ab3b](https://github.com/debuglebowski/slayzone/commit/d2d4ab3b))
- **settings:** Unified theme system with per-section overrides ([06811dba](https://github.com/debuglebowski/slayzone/commit/06811dba))
- **automations:** Add automations domain package ([ca6befbc](https://github.com/debuglebowski/slayzone/commit/ca6befbc))
- **app:** Integrate automations domain + wire IPC ([89577b9d](https://github.com/debuglebowski/slayzone/commit/89577b9d))
- **settings:** Add unified theme definitions + clean up settings dialog ([31273061](https://github.com/debuglebowski/slayzone/commit/31273061))

### 🔥 Performance

- **renderer:** Code-split bundle 7.3MB→3.3MB, always open to kanban ([04d98b68](https://github.com/debuglebowski/slayzone/commit/04d98b68))

### 🩹 Fixes

- **terminal:** Prevent permanent loading state when PTY dies silently ([9ccffe6f](https://github.com/debuglebowski/slayzone/commit/9ccffe6f))
- **worktrees:** Handle unicode filenames and null paths in git diff ([174f6520](https://github.com/debuglebowski/slayzone/commit/174f6520))
- **task:** Notify renderer on all task mutations for cross-view sync ([9ea041ad](https://github.com/debuglebowski/slayzone/commit/9ea041ad))
- **cli:** Populate provider_config and default flags on task/subtask creation ([ca6219d5](https://github.com/debuglebowski/slayzone/commit/ca6219d5))
- **shortcuts:** Let app shortcuts fire inside contenteditable editors ([eb335692](https://github.com/debuglebowski/slayzone/commit/eb335692))
- **terminal:** Restore focus after image paste/drop ([c837c894](https://github.com/debuglebowski/slayzone/commit/c837c894))
- **automations:** Use correct task column names in template context query ([977fd8c9](https://github.com/debuglebowski/slayzone/commit/977fd8c9))
- **ui:** Remove fixed max-width from tooltips for dynamic sizing ([0ef832c9](https://github.com/debuglebowski/slayzone/commit/0ef832c9))
- **terminal:** Extend link range through soft-continuation URL lines ([319db2d2](https://github.com/debuglebowski/slayzone/commit/319db2d2))
- **task-browser:** Dropdown/context menus hidden behind WebContentsView ([21943a6f](https://github.com/debuglebowski/slayzone/commit/21943a6f))
- **file-editor:** Selection invisible on active line in code editor ([3f9bf71c](https://github.com/debuglebowski/slayzone/commit/3f9bf71c))

### 💅 Refactors

- **task:** Extract subtask/tag state into dedicated hooks with external refresh ([66ed2673](https://github.com/debuglebowski/slayzone/commit/66ed2673))
- **tags:** Move tags settings to project level, card layout ([f796b391](https://github.com/debuglebowski/slayzone/commit/f796b391))
- **terminal:** Simplify loop command — remove redundant state, fix tab linger ([514d4943](https://github.com/debuglebowski/slayzone/commit/514d4943))
- **task:** Extract process config into modal dialog ([349fecbb](https://github.com/debuglebowski/slayzone/commit/349fecbb))
- **file-editor:** Use unified theme context ([8f862cd8](https://github.com/debuglebowski/slayzone/commit/8f862cd8))

### 📖 Documentation

- **skill:** Add plain-language writing guidelines to release skill ([370109fd](https://github.com/debuglebowski/slayzone/commit/370109fd))
- **comparison:** Add Codex Monitor, Jean, Polyscope, VibeKanban canonical records ([f35dd8bf](https://github.com/debuglebowski/slayzone/commit/f35dd8bf))
- **comparison:** Add Claude Code canonical competitor record ([65bb6384](https://github.com/debuglebowski/slayzone/commit/65bb6384))
- **comparison:** Add Jean product screenshot for publish-ready ([cf0815a0](https://github.com/debuglebowski/slayzone/commit/cf0815a0))
- **comparison:** Add OpenAI Codex CLI canonical record ([a0355824](https://github.com/debuglebowski/slayzone/commit/a0355824))
- **comparison:** Migrate Superset.sh to canonical publish-ready record ([5a404213](https://github.com/debuglebowski/slayzone/commit/5a404213))
- **comparison:** Migrate AutoClaude to canonical publish-ready record ([73f04419](https://github.com/debuglebowski/slayzone/commit/73f04419))
- **comparison:** Add OpenAI Codex App analysis ([9b6d6266](https://github.com/debuglebowski/slayzone/commit/9b6d6266))

### 🏡 Chore

- **nix:** Update sources to 0.11.0 ([b492b1d1](https://github.com/debuglebowski/slayzone/commit/b492b1d1))
- Update commit-changes skill ([079cde1e](https://github.com/debuglebowski/slayzone/commit/079cde1e))
- Supporting updates for theme + automations ([13e7416f](https://github.com/debuglebowski/slayzone/commit/13e7416f))

### ✅ Tests

- **cli:** Verify provider_config populated on create and subtask-add ([911911c3](https://github.com/debuglebowski/slayzone/commit/911911c3))
- **automations:** Add missing engine and handler tests ([96483c8c](https://github.com/debuglebowski/slayzone/commit/96483c8c))

### ❤️ Contributors

- Debuglebowski

## v0.11.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.10.0...v0.11.0)

### 🚀 Enhancements

- **projects:** Add drag-and-drop reordering to sidebar project list ([#44](https://github.com/debuglebowski/slayzone/pull/44))
- **task:** Add vertical expand/collapse for description editor ([78e0b6c2](https://github.com/debuglebowski/slayzone/commit/78e0b6c2))
- **editor:** Add Alt+Up/Down shortcuts to move list items ([#47](https://github.com/debuglebowski/slayzone/pull/47))
- **terminal:** Expose PTY sessions via REST API and CLI ([0a742cea](https://github.com/debuglebowski/slayzone/commit/0a742cea))
- **providers:** Add GitHub Copilot CLI integration ([767cc008](https://github.com/debuglebowski/slayzone/commit/767cc008))
- **editor:** Add notes editor settings and formatting toolbar ([#50](https://github.com/debuglebowski/slayzone/pull/50))
- **ai-config:** Validate missing description in skill frontmatter ([2915d5d7](https://github.com/debuglebowski/slayzone/commit/2915d5d7))
- **browser:** Open Cmd+Click and middle-click links as new tabs ([71c196e2](https://github.com/debuglebowski/slayzone/commit/71c196e2))
- **integrations:** Filter Linear import and sync by assignee ([e74bb09a](https://github.com/debuglebowski/slayzone/commit/e74bb09a))

### 🩹 Fixes

- **task:** Await worktree auto-create before returning task ([e5466355](https://github.com/debuglebowski/slayzone/commit/e5466355))
- **leaderboard:** Use built-in usage analytics instead of external ccusage CLI ([d09a6bdc](https://github.com/debuglebowski/slayzone/commit/d09a6bdc))
- **usage-analytics:** Search XDG_CONFIG_HOME for Claude Code logs ([3382e214](https://github.com/debuglebowski/slayzone/commit/3382e214))
- **terminal:** Pass actual dims to PTY creation instead of hardcoded 80x24 ([6b0fbeb2](https://github.com/debuglebowski/slayzone/commit/6b0fbeb2))
- **editor:** Clean up list-item-move from PR #47 review ([#47](https://github.com/debuglebowski/slayzone/issues/47))
- Improve error detection and terminal tab distinction ([b765b1a1](https://github.com/debuglebowski/slayzone/commit/b765b1a1))
- Narrow session regex and derive supported-provider list from registry ([6dd14d8f](https://github.com/debuglebowski/slayzone/commit/6dd14d8f))
- **editor:** React import, spellcheck reactivity, rename settings label ([f88800fa](https://github.com/debuglebowski/slayzone/commit/f88800fa))
- **editor:** Align task list checkbox with text vertically ([7fad6600](https://github.com/debuglebowski/slayzone/commit/7fad6600))
- **terminal:** Write PTY data to xterm even when tab is inactive ([5110fd1f](https://github.com/debuglebowski/slayzone/commit/5110fd1f))
- **terminal:** Read Claude credentials from file on Linux/Windows ([#51](https://github.com/debuglebowski/slayzone/pull/51))
- **worktrees:** Link task to worktree before post-creation steps ([3a3065fc](https://github.com/debuglebowski/slayzone/commit/3a3065fc))
- **editor:** Tighten task list checkbox alignment and spacing ([b0cccacc](https://github.com/debuglebowski/slayzone/commit/b0cccacc))
- **editor:** Move spellcheck to wrapper div to avoid TipTap view race ([503da8e8](https://github.com/debuglebowski/slayzone/commit/503da8e8))
- **processes:** Kill entire process tree on stop, not just shell wrapper ([bd2daf91](https://github.com/debuglebowski/slayzone/commit/bd2daf91))
- **task:** Match sub-tasks header height to description header ([43967717](https://github.com/debuglebowski/slayzone/commit/43967717))
- **terminal:** Stop unnecessary detach-reattach cycles on parent re-render ([663fc253](https://github.com/debuglebowski/slayzone/commit/663fc253))

### 💅 Refactors

- **task:** Rework description/sub-tasks into collapsible card pattern ([8544ab7a](https://github.com/debuglebowski/slayzone/commit/8544ab7a))

### 📖 Documentation

- **comparison:** Establish canon structure and skills ([352cfaf2](https://github.com/debuglebowski/slayzone/commit/352cfaf2))
- **comparison:** Migrate Conductor to canonical record ([d7748f54](https://github.com/debuglebowski/slayzone/commit/d7748f54))
- **skill:** Add screenshot rules to competitor-research ([4cce3e2c](https://github.com/debuglebowski/slayzone/commit/4cce3e2c))

### 🏡 Chore

- **nix:** Update sources to 0.10.0 ([37767ee7](https://github.com/debuglebowski/slayzone/commit/37767ee7))
- **skills:** Sync comparison skills across providers ([74c8f009](https://github.com/debuglebowski/slayzone/commit/74c8f009))

### ❤️ Contributors

- Debuglebowski
- Sfarestam
- Stefan Farestam
- Kdrapel ([@kdrapel](https://github.com/kdrapel))
- Adam Scott ([@adamsco](https://github.com/adamsco))

## v0.10.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.9.0...v0.10.0)

### 🚀 Enhancements

- Add Qwen Code CLI integration - Add qwen-code terminal adapter with session detection, error handling, and validation - Register Qwen Code in AI config provider registry with MCP support - Update onboarding dialog and task detail UI to include Qwen Code option ([dda85049](https://github.com/debuglebowski/slayzone/commit/dda85049))
- **usage-analytics:** Add Qwen Code usage tracking parser - Add parseQwenFiles() to parse ~/.qwen/projects/<project>/chats/*.jsonl - Integrate Qwen parser into refreshUsageData cache refresh - Add qwen-code provider to PROVIDER_USAGE_SUPPORT - Update UI messaging to include Qwen in supported providers ([9b27735c](https://github.com/debuglebowski/slayzone/commit/9b27735c))
- **provider:** Add support for Qwen ([7493dd1f](https://github.com/debuglebowski/slayzone/commit/7493dd1f))
- **release:** Group discord notification items by category ([cb784232](https://github.com/debuglebowski/slayzone/commit/cb784232))
- **browser:** Screenshot browser view directly instead of region selection ([d6633816](https://github.com/debuglebowski/slayzone/commit/d6633816))

### 🩹 Fixes

- Add missing Qwen entry for migration ([23bd7af8](https://github.com/debuglebowski/slayzone/commit/23bd7af8))
- Improve terminal adapters and usage analytics parsers ([760d5d5d](https://github.com/debuglebowski/slayzone/commit/760d5d5d))
- **provider:** Qwen adapter error check on stripped data, parser dedup collision ([f5fd4253](https://github.com/debuglebowski/slayzone/commit/f5fd4253))
- **shortcuts:** Disable global shortcuts when modal dialogs are open ([#46](https://github.com/debuglebowski/slayzone/pull/46))
- **browser:** Let native edit shortcuts pass through to browser view ([d310f2c8](https://github.com/debuglebowski/slayzone/commit/d310f2c8))
- **browser:** Use mainFrame.executeJavaScript for browser view JS execution ([8b0ae88c](https://github.com/debuglebowski/slayzone/commit/8b0ae88c))

### 💅 Refactors

- **shortcuts:** Replace manual modal guards with useGuardedHotkeys + withModalGuard ([9f743695](https://github.com/debuglebowski/slayzone/commit/9f743695))

### 🏡 Chore

- **nix:** Update sources to 0.9.0 ([1545845c](https://github.com/debuglebowski/slayzone/commit/1545845c))

### ❤️ Contributors

- Debuglebowski
- Adam Scott ([@adamsco](https://github.com/adamsco))
- Kdrapel ([@kdrapel](https://github.com/kdrapel))

## v0.9.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.8.0...v0.9.0)

### 🚀 Enhancements

- **shortcuts:** Add Cmd+Alt+R terminal restart and Cmd+L browser URL focus ([8da253a](https://github.com/debuglebowski/slayzone/commit/8da253a))
- **shortcuts:** Show ⌘⌥R hint in terminal restart dropdown menu item ([774418f](https://github.com/debuglebowski/slayzone/commit/774418f))
- **browser:** Add loading animation before first page load ([d7ca198](https://github.com/debuglebowski/slayzone/commit/d7ca198))
- **browser:** Auto-open panel on CLI navigate, add --panel flag ([7394cd5](https://github.com/debuglebowski/slayzone/commit/7394cd5))
- **feedback:** Add GitHub/Discord banner to feedback dialog ([7677dd3](https://github.com/debuglebowski/slayzone/commit/7677dd3))
- **feedback:** Widen dialog to 1100px, reduce height to 60vh ([db7a333](https://github.com/debuglebowski/slayzone/commit/db7a333))
- **shortcuts:** Add Cmd+Shift+A shortcut for attention panel ([13a6e60](https://github.com/debuglebowski/slayzone/commit/13a6e60))
- **ai-config:** Improve skill frontmatter workflow ([c052cd3](https://github.com/debuglebowski/slayzone/commit/c052cd3))
- **skills:** Update local skill definitions ([375695a](https://github.com/debuglebowski/slayzone/commit/375695a))

### 🩹 Fixes

- **terminal:** Prevent stuck loading spinner on task reopen ([8cddb07](https://github.com/debuglebowski/slayzone/commit/8cddb07))
- **shortcuts:** Use e.code fallback for macOS Alt dead-key characters ([db9c2a3](https://github.com/debuglebowski/slayzone/commit/db9c2a3))
- **processes:** Resolve user PATH from interactive shell for spawned processes ([04cef9a](https://github.com/debuglebowski/slayzone/commit/04cef9a))
- **terminal:** Handle OSC 8 links, add hover tooltips, restore pointer cursor ([4f1cf49](https://github.com/debuglebowski/slayzone/commit/4f1cf49))
- **usage:** Enforce rate-limit backoff for all providers, show stale data on error ([b8b4110](https://github.com/debuglebowski/slayzone/commit/b8b4110))

### 💅 Refactors

- **shortcuts:** Replace hardcoded shortcut displays with useShortcutDisplay hook ([5a3814d](https://github.com/debuglebowski/slayzone/commit/5a3814d))

### ❤️ Contributors

- Debuglebowski

## v0.8.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.7.0...v0.8.0)

### 🚀 Enhancements

- **cli:** Add --description flag to create, update, subtask-add ([#43](https://github.com/debuglebowski/slayzone/pull/43))
- **task:** Set converted temporary tasks to in-progress status ([9fb165a](https://github.com/debuglebowski/slayzone/commit/9fb165a))
- **ui:** Add close button to toast notifications ([dd75c79](https://github.com/debuglebowski/slayzone/commit/dd75c79))
- Add shortcut definitions registry and display utilities ([3c67aad](https://github.com/debuglebowski/slayzone/commit/3c67aad))
- Add Zustand shortcut store with IPC wiring ([f63880b](https://github.com/debuglebowski/slayzone/commit/f63880b))
- Add KeyRecorder component for shortcut capture ([819c605](https://github.com/debuglebowski/slayzone/commit/819c605))
- Make shortcuts dialog interactive with rebinding support ([da51bb0](https://github.com/debuglebowski/slayzone/commit/da51bb0))
- Use dynamic shortcut bindings in App.tsx hotkey handlers ([fd76ad2](https://github.com/debuglebowski/slayzone/commit/fd76ad2))
- Rebuild Electron menu on shortcut changes ([49d76be](https://github.com/debuglebowski/slayzone/commit/49d76be))
- Wire Task Panels and Terminal shortcuts to shortcut store ([816d695](https://github.com/debuglebowski/slayzone/commit/816d695))
- Warn about cross-scope shortcut shadows ([951c2dd](https://github.com/debuglebowski/slayzone/commit/951c2dd))
- **worktree:** Multi-fallback branch cleanup on worktree removal ([fa9fb72](https://github.com/debuglebowski/slayzone/commit/fa9fb72))
- **shortcuts:** Register missing shortcuts, wire TaskDetailPage to store ([66b8232](https://github.com/debuglebowski/slayzone/commit/66b8232))
- **changelog:** Auto-expand all new versions in What's New dialog ([77a1876](https://github.com/debuglebowski/slayzone/commit/77a1876))

### 🩹 Fixes

- **task:** Make task/project props instead of local state to fix stale cwd ([#38](https://github.com/debuglebowski/slayzone/pull/38))
- **cli:** Use uniform === undefined guard in tasks update ([19007e2](https://github.com/debuglebowski/slayzone/commit/19007e2))
- Swap keys on conflict reassign instead of removing override ([dcac80b](https://github.com/debuglebowski/slayzone/commit/dcac80b))
- Ensure App.tsx re-renders on shortcut override changes ([c98ad72](https://github.com/debuglebowski/slayzone/commit/c98ad72))
- Address PR review feedback ([fdba31e](https://github.com/debuglebowski/slayzone/commit/fdba31e))
- **ci:** Grant contents:write to release PR dry-run workflow ([033cf6b](https://github.com/debuglebowski/slayzone/commit/033cf6b))

### 💅 Refactors

- Remove unused isCustomized and removeOverride from shortcut store ([b4e0c34](https://github.com/debuglebowski/slayzone/commit/b4e0c34))
- **shortcuts:** Extract @slayzone/shortcuts package, fix before-input-event overrides ([dd1ac20](https://github.com/debuglebowski/slayzone/commit/dd1ac20))

### 🏡 Chore

- **nix:** Update sources to 0.7.0 ([3d98c4c](https://github.com/debuglebowski/slayzone/commit/3d98c4c))
- **website:** Replace legacy build with @astrojs/sitemap ([f5f4ae0](https://github.com/debuglebowski/slayzone/commit/f5f4ae0))

### ✅ Tests

- Add unit tests for shortcut utilities and E2E for custom shortcuts ([a1abd98](https://github.com/debuglebowski/slayzone/commit/a1abd98))

### ❤️ Contributors

- Debuglebowski
- Adam Scott ([@adamsco](https://github.com/adamsco))
- TheoBerglin

## v0.7.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.6.1...v0.7.0)

### 🚀 Enhancements

- **platform:** Add @slayzone/platform package with Linux XDG compliance ([314156e](https://github.com/debuglebowski/slayzone/commit/314156e))
- **platform:** Cross-platform CLI install via @slayzone/platform ([0ef2a96](https://github.com/debuglebowski/slayzone/commit/0ef2a96))
- **terminal:** Shell fallback + session-not-found on CLI crash ([715cc64](https://github.com/debuglebowski/slayzone/commit/715cc64))
- **task:** Clickable status icon in task header ([d2e572b](https://github.com/debuglebowski/slayzone/commit/d2e572b))
- **tasks:** Add status icons to kanban column headers ([5e26ae9](https://github.com/debuglebowski/slayzone/commit/5e26ae9))
- **worktree:** Branch deletion on remove, fix listBranches regex ([d628330](https://github.com/debuglebowski/slayzone/commit/d628330))
- **backup:** Auto-backup database before schema migrations ([aefa768](https://github.com/debuglebowski/slayzone/commit/aefa768))
- **website:** Add "Developers love SlayZone" testimonials section ([51d6e80](https://github.com/debuglebowski/slayzone/commit/51d6e80))
- **website:** Add "fall in love with terminals" deep-ocean banner ([15d8905](https://github.com/debuglebowski/slayzone/commit/15d8905))
- **website:** Rename testimonials heading, add Drizzle testimonial ([f85811a](https://github.com/debuglebowski/slayzone/commit/f85811a))
- **website:** Add canonical tags to all pages ([bb0ed50](https://github.com/debuglebowski/slayzone/commit/bb0ed50))
- **task:** Add scroll support for sub-task list ([77c5c21](https://github.com/debuglebowski/slayzone/commit/77c5c21))
- **website:** Add features page with animated sections ([246a564](https://github.com/debuglebowski/slayzone/commit/246a564))
- **browser:** Add keyboard capture toggle for browser panel ([21b6974](https://github.com/debuglebowski/slayzone/commit/21b6974))
- **website:** Refine features page animations and add sections 2-4 ([531fd97](https://github.com/debuglebowski/slayzone/commit/531fd97))
- **worktree:** Copy presets for ignored files ([e5e524e](https://github.com/debuglebowski/slayzone/commit/e5e524e))
- **website:** Rebuild section 6 diff + section 7 commit graph with SVG, scroll animation ([4176e3f](https://github.com/debuglebowski/slayzone/commit/4176e3f))
- **website:** Unhide section 8 PR with terminal split layout ([85edaed](https://github.com/debuglebowski/slayzone/commit/85edaed))
- **website:** Unhide section 9 editor with filetree toggle, file tabs ([e4d7524](https://github.com/debuglebowski/slayzone/commit/e4d7524))
- **website:** Unhide sections 10 processes + 9 editor title, process card layout ([3208b8f](https://github.com/debuglebowski/slayzone/commit/3208b8f))
- **website:** Unhide section 11 usage popover with cursor animation, blurred terminal bg ([7c73fdb](https://github.com/debuglebowski/slayzone/commit/7c73fdb))
- **website:** Rebuild section 12 usage stats with dashboard layout, area chart, stat cards ([39bc76b](https://github.com/debuglebowski/slayzone/commit/39bc76b))
- **website:** Unhide sections 11-13, integrations hub animation, logo asset ([c6ee488](https://github.com/debuglebowski/slayzone/commit/c6ee488))
- **website:** Unhide sections 14-16, app shell for all, explode grid, attention cursor animation ([e68a9ea](https://github.com/debuglebowski/slayzone/commit/e68a9ea))
- **browser:** Migrate browser panel from webview to WebContentsView ([fb652ef](https://github.com/debuglebowski/slayzone/commit/fb652ef))
- **website:** Migrate site to astro ([d395833](https://github.com/debuglebowski/slayzone/commit/d395833))
- **browser:** Show pause overlay when popover overlaps WebContentsView ([4ee5b9d](https://github.com/debuglebowski/slayzone/commit/4ee5b9d))

### 🩹 Fixes

- **file-editor:** Hide scrollbar on editor tab bar ([853e076](https://github.com/debuglebowski/slayzone/commit/853e076))
- **platform:** Validate CLI source exists before creating symlink ([499886a](https://github.com/debuglebowski/slayzone/commit/499886a))
- **platform:** Validate CLI source on Windows, add cleanup TODOs ([97f21da](https://github.com/debuglebowski/slayzone/commit/97f21da))
- **platform:** Guard Windows shim write, add migration tests ([9c8b5e3](https://github.com/debuglebowski/slayzone/commit/9c8b5e3))
- **platform:** Port tests to vitest, show-once migration dialog, cleanup ([d7a403d](https://github.com/debuglebowski/slayzone/commit/d7a403d))
- **file-editor:** Load persisted expanded folders on mount ([a5c3351](https://github.com/debuglebowski/slayzone/commit/a5c3351))
- **website:** Add www→apex 301 redirect for Cloudflare Pages ([f6efd62](https://github.com/debuglebowski/slayzone/commit/f6efd62))
- **worktree:** Normalize relative paths, reset sessions on worktree change ([2a1f781](https://github.com/debuglebowski/slayzone/commit/2a1f781))
- **app:** Recover from renderer crashes by reloading on render-process-gone ([d346d45](https://github.com/debuglebowski/slayzone/commit/d346d45))
- **integrations:** Backoff discovery polling when offline ([0cc736f](https://github.com/debuglebowski/slayzone/commit/0cc736f))
- **integrations:** Sanitize Jira domain input, improve fetch error message ([0340089](https://github.com/debuglebowski/slayzone/commit/0340089))
- **processes:** Spawn via user shell instead of /bin/sh ([5043dad](https://github.com/debuglebowski/slayzone/commit/5043dad))
- **app:** Recover from renderer crash, enrich crash diagnostics ([c00f489](https://github.com/debuglebowski/slayzone/commit/c00f489))
- **backup:** Clean up old migration backups, keep last 3 ([1909517](https://github.com/debuglebowski/slayzone/commit/1909517))
- **browser:** Handle webview load failures to prevent renderer crash ([3bba164](https://github.com/debuglebowski/slayzone/commit/3bba164))
- **terminal:** Support Shift+Enter for newline in AI mode prompts ([#37](https://github.com/debuglebowski/slayzone/pull/37))
- **terminal:** Remove unused toast import and variables ([266f415](https://github.com/debuglebowski/slayzone/commit/266f415))
- **cwd:** Fall back to project root when no repo selected ([#41](https://github.com/debuglebowski/slayzone/pull/41))
- **task:** Clear worktree fields + conversation IDs only on actual project change ([57baf8e](https://github.com/debuglebowski/slayzone/commit/57baf8e))

### 💅 Refactors

- **settings:** Decouple leaderboard/usage-analytics from tab system ([bd76d7a](https://github.com/debuglebowski/slayzone/commit/bd76d7a))
- **worktree:** Remove "remember for project" from copy dialog ([3d8b073](https://github.com/debuglebowski/slayzone/commit/3d8b073))
- **website:** Rebuild section 5 git panel with SVG graph, card layout, diff ([6e4a820](https://github.com/debuglebowski/slayzone/commit/6e4a820))
- **website:** Unify section 5/6 layout, move diff to dedicated section ([f101b97](https://github.com/debuglebowski/slayzone/commit/f101b97))
- **terminal:** Require Cmd+Click for links, remove pointer cursor ([1a514ff](https://github.com/debuglebowski/slayzone/commit/1a514ff))
- **task:** Remove pid and timer from process items ([c11da43](https://github.com/debuglebowski/slayzone/commit/c11da43))
- **website:** Section 16 terminal→kanban animation, faster timing, fix reset flash ([0668dcf](https://github.com/debuglebowski/slayzone/commit/0668dcf))

### 📖 Documentation

- **website:** Update features page section titles and descriptions ([41992b9](https://github.com/debuglebowski/slayzone/commit/41992b9))
- **browser:** Working note for WebContentsView migration ([29de01a](https://github.com/debuglebowski/slayzone/commit/29de01a))
- **browser:** Platform options research note ([e77d1e1](https://github.com/debuglebowski/slayzone/commit/e77d1e1))

### 🏡 Chore

- **nix:** Update sources to 0.6.1 ([7d8b5ac](https://github.com/debuglebowski/slayzone/commit/7d8b5ac))
- **website:** Tweak testimonials title, remove subtitle, nerf VS Code dopamine ([7d3bb00](https://github.com/debuglebowski/slayzone/commit/7d3bb00))
- Upgrade electron 39→41, electron-builder 25→26 ([f7e90ac](https://github.com/debuglebowski/slayzone/commit/f7e90ac))
- **website:** Increase worktree animation size, tighten spacing ([73b1b99](https://github.com/debuglebowski/slayzone/commit/73b1b99))
- **website:** Swap diff/commits order, increase git panel display time ([55ccabd](https://github.com/debuglebowski/slayzone/commit/55ccabd))
- Relicense from Apache 2.0 to GPL v3 ([afddd80](https://github.com/debuglebowski/slayzone/commit/afddd80))
- Add website to pnpm workspace, update build scripts ([14ffe7f](https://github.com/debuglebowski/slayzone/commit/14ffe7f))

### ✅ Tests

- **browser:** E2E tests for WebContentsView browser panel ([a565ac0](https://github.com/debuglebowski/slayzone/commit/a565ac0))

### ❤️ Contributors

- Debuglebowski
- Shivansh Singh ([@wise-toddler](https://github.com/wise-toddler))
- Adam Scott ([@adamsco](https://github.com/adamsco))

## v0.6.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.5.0...v0.6.1)

### 🚀 Enhancements

- Show process titles on terminal tabs and process rows ([c837e8f](https://github.com/debuglebowski/slayzone/commit/c837e8f))
- **file-editor:** Add refresh button to file tree sidebar ([74ce25f](https://github.com/debuglebowski/slayzone/commit/74ce25f))
- **usage:** Add 2x boost pill indicator for Anthropic Spring Break promo ([4b2364f](https://github.com/debuglebowski/slayzone/commit/4b2364f))
- **projects:** Add multi-repo support with auto-detection ([37860ba](https://github.com/debuglebowski/slayzone/commit/37860ba))
- **telemetry:** Inline dev PostHog key for local usage tracking ([cb95631](https://github.com/debuglebowski/slayzone/commit/cb95631))
- **integrations:** Add Jira Cloud integration behind labs flag ([4f5b13a](https://github.com/debuglebowski/slayzone/commit/4f5b13a))
- Make processes panel, integrations, and jira generally available ([27b5a83](https://github.com/debuglebowski/slayzone/commit/27b5a83))
- **terminal:** Show process names on terminal tabs with duplicate numbering ([682ee5b](https://github.com/debuglebowski/slayzone/commit/682ee5b))
- **integrations:** Put Jira integration behind labs flag ([5b76228](https://github.com/debuglebowski/slayzone/commit/5b76228))

### 🩹 Fixes

- **file-editor:** Clear collapsed folder cache on fs change ([643d0c2](https://github.com/debuglebowski/slayzone/commit/643d0c2))
- **usage:** Normalize spacers around boost pill and usage bars to w-4 ([8ce4f5f](https://github.com/debuglebowski/slayzone/commit/8ce4f5f))
- **usage:** Improve boost pill popover layout and fix promo link ([19622f6](https://github.com/debuglebowski/slayzone/commit/19622f6))

### 💅 Refactors

- **integrations:** Extract ProviderAdapter interface for Linear/GitHub ([b33cfb6](https://github.com/debuglebowski/slayzone/commit/b33cfb6))
- **integrations:** Add generic provider-dispatched IPC + useProviderData hook ([d20a527](https://github.com/debuglebowski/slayzone/commit/d20a527))

### 🏡 Chore

- **nix:** Update sources to 0.5.0 ([861a9c4](https://github.com/debuglebowski/slayzone/commit/861a9c4))

### ❤️ Contributors

- Debuglebowski

## v0.5.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.4.0...v0.5.0)

### 🚀 Enhancements

- **task:** Add fullscreen description dialog, remove AI generation ([4c0f3a4](https://github.com/debuglebowski/slayzone/commit/4c0f3a4))
- **processes:** Add per-process stats (duration, CPU, memory, restart count) ([aa84716](https://github.com/debuglebowski/slayzone/commit/aa84716))
- **telemetry:** Add 87 feature usage analytics events via hybrid IPC+inline approach ([508bc43](https://github.com/debuglebowski/slayzone/commit/508bc43))
- **terminal:** Add CPU/memory/duration stats to Active Terminals popover ([c84e895](https://github.com/debuglebowski/slayzone/commit/c84e895))
- **terminal:** Add pulse grid loading animation ([5342e75](https://github.com/debuglebowski/slayzone/commit/5342e75))
- **task:** Replace manual loading state with React Suspense ([9989bdb](https://github.com/debuglebowski/slayzone/commit/9989bdb))
- **usage-analytics:** Add usage analytics domain with token tracking ([c41948b](https://github.com/debuglebowski/slayzone/commit/c41948b))
- **worktrees:** Handle diverged local/remote branches in commit graph ([354aabd](https://github.com/debuglebowski/slayzone/commit/354aabd))
- **sidebar:** Move leaderboard + usage buttons to sidebar footer ([b77b1a7](https://github.com/debuglebowski/slayzone/commit/b77b1a7))
- **telemetry:** Add exception autocapture for opted-in users ([63b24ef](https://github.com/debuglebowski/slayzone/commit/63b24ef))
- **tasks:** Support dropping tasks into empty list-view groups ([b5ca241](https://github.com/debuglebowski/slayzone/commit/b5ca241))
- **terminal:** Add clickable URLs via inline link provider ([d46b794](https://github.com/debuglebowski/slayzone/commit/d46b794))
- **terminal:** Add clickable file paths + modifier key routing ([87b6061](https://github.com/debuglebowski/slayzone/commit/87b6061))
- **terminal:** Add one-time toast hints for Cmd+Shift+Click ([48d4c0a](https://github.com/debuglebowski/slayzone/commit/48d4c0a))
- **usage:** Add keychain auth type for custom usage providers ([7e224cf](https://github.com/debuglebowski/slayzone/commit/7e224cf))
- **terminal:** Detect soft-wrapped URLs across non-wrapped lines ([9d6209f](https://github.com/debuglebowski/slayzone/commit/9d6209f))
- **website:** Add cookieless PostHog analytics via managed proxy ([7516e93](https://github.com/debuglebowski/slayzone/commit/7516e93))
- **worktrees:** Replace rebase/merge buttons with sync dropdown and merge-to-parent ([2a47f80](https://github.com/debuglebowski/slayzone/commit/2a47f80))
- **perf:** Startup performance marks, suspense cache prefetch, drop PostHogProvider ([7cf9444](https://github.com/debuglebowski/slayzone/commit/7cf9444))
- **website:** Track download and GitHub button clicks ([3b2d91f](https://github.com/debuglebowski/slayzone/commit/3b2d91f))
- **worktrees:** Add "Use existing branch" option to worktree creation dropdown ([b232ceb](https://github.com/debuglebowski/slayzone/commit/b232ceb))
- **terminal:** Add Cmd+Up/Down shortcuts to scroll to top/bottom ([ef238a1](https://github.com/debuglebowski/slayzone/commit/ef238a1))

### 🩹 Fixes

- **worktrees:** Return empty array when repo has no git remotes ([72e6db6](https://github.com/debuglebowski/slayzone/commit/72e6db6))
- Guard webContents.send() against disposed render frames ([3619c26](https://github.com/debuglebowski/slayzone/commit/3619c26))
- **worktrees:** Exclude OS/editor artifacts from worktree file copy ([70aaba4](https://github.com/debuglebowski/slayzone/commit/70aaba4))
- **task:** Equalize task detail padding ([3e0bf79](https://github.com/debuglebowski/slayzone/commit/3e0bf79))
- **terminal:** Show loading state during buffer replay on tab activation ([1951314](https://github.com/debuglebowski/slayzone/commit/1951314))
- **mcp:** Use dynamic port allocation to prevent EADDRINUSE on restart ([1015e2a](https://github.com/debuglebowski/slayzone/commit/1015e2a))
- **nix:** Glob .desktop file in AppImage extraction ([eba2127](https://github.com/debuglebowski/slayzone/commit/eba2127))
- **browser:** Improve CAPTCHA compatibility in webview ([bd160ab](https://github.com/debuglebowski/slayzone/commit/bd160ab))
- **browser:** Guard disposed frames, allow OAuth popups, remove stale chrome API fakes ([0406b34](https://github.com/debuglebowski/slayzone/commit/0406b34))
- **browser:** Skip tab creation for new-window popup disposition ([d729325](https://github.com/debuglebowski/slayzone/commit/d729325))
- **browser:** Spoof navigator.userAgentData, skip hardening in OAuth popups ([f5e8cad](https://github.com/debuglebowski/slayzone/commit/f5e8cad))
- **browser:** Drop webPreferences override from OAuth popup options ([4c342e8](https://github.com/debuglebowski/slayzone/commit/4c342e8))
- **worktrees:** Use async fs ops in copyIgnoredFiles to prevent UI freeze ([4b89c04](https://github.com/debuglebowski/slayzone/commit/4b89c04))
- **tutorial:** Scale scene animation to fit smaller viewports ([3ef15bd](https://github.com/debuglebowski/slayzone/commit/3ef15bd))
- **worktrees:** Correct graph layout for diverged branches ([470099c](https://github.com/debuglebowski/slayzone/commit/470099c))

### 💅 Refactors

- **worktrees:** Redesign copy-files dialog with card-based mode picker ([cdf496c](https://github.com/debuglebowski/slayzone/commit/cdf496c))
- **task-terminals:** Remove redundant loading state from TerminalContainer ([cfd3181](https://github.com/debuglebowski/slayzone/commit/cfd3181))
- **terminal:** Remove unused useCallback import ([f95c1ee](https://github.com/debuglebowski/slayzone/commit/f95c1ee))
- **app:** Extract 5 self-contained hooks from App.tsx ([a5f8876](https://github.com/debuglebowski/slayzone/commit/a5f8876))
- **app:** Extract dialog state from App.tsx into zustand store ([de13d6e](https://github.com/debuglebowski/slayzone/commit/de13d6e))

### 📖 Documentation

- Add webauthn-passkeys research notes ([051c982](https://github.com/debuglebowski/slayzone/commit/051c982))

### 🏡 Chore

- **nix:** Update sources to 0.4.0 ([4327416](https://github.com/debuglebowski/slayzone/commit/4327416))
- **integrations:** Remove noisy discovery log ([b642d8b](https://github.com/debuglebowski/slayzone/commit/b642d8b))
- Add graph-visual-report.html to gitignore ([2236803](https://github.com/debuglebowski/slayzone/commit/2236803))

### ✅ Tests

- **worktrees:** Add diverged-branch layout tests and visual test runner ([962dbe4](https://github.com/debuglebowski/slayzone/commit/962dbe4))

### ❤️ Contributors

- Debuglebowski

## v0.4.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.3.1...v0.4.0)

### 🚀 Enhancements

- Enable React Compiler for auto-memoization ([28408af](https://github.com/debuglebowski/slayzone/commit/28408af))
- Unify sync UI for Linear/GitHub + surface unlinked tasks ([5a8793e](https://github.com/debuglebowski/slayzone/commit/5a8793e))
- **worktrees:** Persist commit graph display config per instance ([8651d88](https://github.com/debuglebowski/slayzone/commit/8651d88))
- **settings:** Add Git panel settings with commit graph defaults ([f1e8406](https://github.com/debuglebowski/slayzone/commit/f1e8406))

### 🔥 Performance

- Batch 5 IPC calls into single loadBoardData handler ([a26c52a](https://github.com/debuglebowski/slayzone/commit/a26c52a))
- **worktrees:** Virtualize commit graph — 56% DOM reduction ([920a2ce](https://github.com/debuglebowski/slayzone/commit/920a2ce))
- Code splitting — main bundle 8.5MB → 5.7MB (-33%) ([60394ae](https://github.com/debuglebowski/slayzone/commit/60394ae))
- **db:** Add SQLite pragma tuning for WAL mode ([ee594c3](https://github.com/debuglebowski/slayzone/commit/ee594c3))
- **terminal:** Disable cursor blink on hidden terminals ([93e2055](https://github.com/debuglebowski/slayzone/commit/93e2055))
- **terminal:** Batch PTY writes with requestAnimationFrame ([f183710](https://github.com/debuglebowski/slayzone/commit/f183710))
- **terminal:** Enable WebGL renderer + harden underline filtering ([f0fc088](https://github.com/debuglebowski/slayzone/commit/f0fc088))
- Auto-discover domain entries for Vite dep pre-bundling ([ba4036b](https://github.com/debuglebowski/slayzone/commit/ba4036b))
- **diagnostics:** Defer retention sweep on startup ([004427c](https://github.com/debuglebowski/slayzone/commit/004427c))

### 🩹 Fixes

- **nix:** Correct AppImage artifact name in update-nix-sources ([90cec76](https://github.com/debuglebowski/slayzone/commit/90cec76))
- **ui:** Prevent xterm scrollbar punch-through on hidden tabs ([d76f161](https://github.com/debuglebowski/slayzone/commit/d76f161))
- **worktrees:** Rewrite commit graph column layout + fix slash branch parsing ([e5d619a](https://github.com/debuglebowski/slayzone/commit/e5d619a))
- Use separate MCP ports for dev/prod to prevent notification collision ([1473fe3](https://github.com/debuglebowski/slayzone/commit/1473fe3))
- Always use mode-based port, don't read stale value from DB ([3db9215](https://github.com/debuglebowski/slayzone/commit/3db9215))
- **worktrees:** Always show first/last base commit in collapsed mode + card padding ([5ddef98](https://github.com/debuglebowski/slayzone/commit/5ddef98))
- Sync-now dispatches to both Linear and GitHub, extend push/pull to support Linear ([a8f643e](https://github.com/debuglebowski/slayzone/commit/a8f643e))
- Notify renderer after sync/discovery changes ([88f2119](https://github.com/debuglebowski/slayzone/commit/88f2119))
- **terminal:** Prevent full buffer replay on cached terminal reattach ([2bcf218](https://github.com/debuglebowski/slayzone/commit/2bcf218))
- Archive local task when remote issue is gone ([772f81f](https://github.com/debuglebowski/slayzone/commit/772f81f))
- Batch sync status fetch, clean project connections, guard notify ([8ed09cd](https://github.com/debuglebowski/slayzone/commit/8ed09cd))
- Archive local task when Linear issue is archived (not just completed) ([12ab94d](https://github.com/debuglebowski/slayzone/commit/12ab94d))
- **worktrees:** Rewrite collapsed graph, fix phantom edges and merge-into reparenting ([fb038d2](https://github.com/debuglebowski/slayzone/commit/fb038d2))
- **worktrees:** Polish graph indicators and display popover layout ([1979015](https://github.com/debuglebowski/slayzone/commit/1979015))
- **worktrees:** Match commit graph header spacing with home tab ([7f7bbd5](https://github.com/debuglebowski/slayzone/commit/7f7bbd5))
- **worktrees:** Add missing entries to graph legend popover ([d3a3d8c](https://github.com/debuglebowski/slayzone/commit/d3a3d8c))
- **worktrees:** Skip non-origin remotes in commit graph ([9640281](https://github.com/debuglebowski/slayzone/commit/9640281))
- **worktrees:** Refresh commit graph on push/pull ([001a00c](https://github.com/debuglebowski/slayzone/commit/001a00c))

### 💅 Refactors

- **worktrees:** Merge Branches tab into General, remove bottom shadow ([cb0bbef](https://github.com/debuglebowski/slayzone/commit/cb0bbef))
- **worktrees:** Simplify commit graph settings ([abe50fb](https://github.com/debuglebowski/slayzone/commit/abe50fb))
- **tasks:** Clean up kanban display popover layout ([60d9c07](https://github.com/debuglebowski/slayzone/commit/60d9c07))

### 🏡 Chore

- Update perf status, clean up stale working notes ([aadf213](https://github.com/debuglebowski/slayzone/commit/aadf213))
- Remove performance working notes, gitignore bundle-report ([8c91d71](https://github.com/debuglebowski/slayzone/commit/8c91d71))

### ✅ Tests

- Real-API integration tests for Linear and GitHub ([4428d30](https://github.com/debuglebowski/slayzone/commit/4428d30))
- Harden integration tests — push/pull, unlinked, pagination, errors ([9f159fc](https://github.com/debuglebowski/slayzone/commit/9f159fc))
- Fill remaining coverage gaps — guards, resync, status mapping, batch ([0081cb5](https://github.com/debuglebowski/slayzone/commit/0081cb5))
- Complete handler coverage — connect, list, connection mgmt, disconnect ([7e7c9b8](https://github.com/debuglebowski/slayzone/commit/7e7c9b8))

### ❤️ Contributors

- Debuglebowski

## v0.3.1

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.3.0...v0.3.1)

### 🚀 Enhancements

- **worktrees:** Redesign git general tab — merge sections, add PR actions ([e188380](https://github.com/debuglebowski/slayzone/commit/e188380))
- **worktrees:** Always show visual fork in branch tab, parent as main track ([e4370a7](https://github.com/debuglebowski/slayzone/commit/e4370a7))
- **ui:** Make active task tab more visually prominent ([73dec5e](https://github.com/debuglebowski/slayzone/commit/73dec5e))
- **worktrees:** Copy git-ignored files when creating worktrees ([4a1c252](https://github.com/debuglebowski/slayzone/commit/4a1c252))
- **worktrees:** Per-project copy behavior for git-ignored files ([77db895](https://github.com/debuglebowski/slayzone/commit/77db895))
- **release:** Discord notification on publish ([c90b451](https://github.com/debuglebowski/slayzone/commit/c90b451))
- Persist home panel visibility + git tab per project ([77d97e4](https://github.com/debuglebowski/slayzone/commit/77d97e4))
- **worktrees:** Configurable branch-focused commit graph ([f806641](https://github.com/debuglebowski/slayzone/commit/f806641))
- Add leaderboard item to getting started checklist ([796b478](https://github.com/debuglebowski/slayzone/commit/796b478))
- Make leaderboard tab generally available ([45b82bb](https://github.com/debuglebowski/slayzone/commit/45b82bb))
- Move context manager, integrations, tests panel to Labs settings ([3754986](https://github.com/debuglebowski/slayzone/commit/3754986))
- **settings:** Add leaderboard toggle in General settings ([18eae8b](https://github.com/debuglebowski/slayzone/commit/18eae8b))
- **processes:** Add stop action to process panel ([cf91b04](https://github.com/debuglebowski/slayzone/commit/cf91b04))
- **processes:** Wire stop action through preload and types ([f85b92a](https://github.com/debuglebowski/slayzone/commit/f85b92a))
- **website:** Add WCAG 2.1 AA accessibility support ([018d828](https://github.com/debuglebowski/slayzone/commit/018d828))
- Add inline feedback dialog with Discord forum integration ([ffa77e2](https://github.com/debuglebowski/slayzone/commit/ffa77e2))
- **feedback:** Add delete thread with Discord notification ([83faa11](https://github.com/debuglebowski/slayzone/commit/83faa11))
- **feedback:** Move delete to sidebar items, add privacy warning ([b8f4591](https://github.com/debuglebowski/slayzone/commit/b8f4591))
- **website:** Add sitemap.xml and robots.txt ([b4d47b8](https://github.com/debuglebowski/slayzone/commit/b4d47b8))
- **worktrees:** Add graph legend popover, synthetic branch tooltips ([4b04410](https://github.com/debuglebowski/slayzone/commit/4b04410))
- **worktrees:** Add full-file toggle to diff viewer ([fe9dd4d](https://github.com/debuglebowski/slayzone/commit/fe9dd4d))

### 🩹 Fixes

- **release:** Regenerate changelog with post-rebase commit hashes ([bc186af](https://github.com/debuglebowski/slayzone/commit/bc186af))
- **release:** Generate changelog after push to avoid stale hashes ([f972762](https://github.com/debuglebowski/slayzone/commit/f972762))
- **website:** Update head title to "Desktop Kanban for AI Coding Agents" ([7ee4f70](https://github.com/debuglebowski/slayzone/commit/7ee4f70))
- **e2e:** Prevent worktree tests from leaking branches into main repo ([b80a3b4](https://github.com/debuglebowski/slayzone/commit/b80a3b4))
- **website:** Download button URLs match actual release asset names ([cb66a8d](https://github.com/debuglebowski/slayzone/commit/cb66a8d))
- **ui:** Make sidebar project list scrollable when overflowing ([35a41a3](https://github.com/debuglebowski/slayzone/commit/35a41a3))
- **worktrees:** Lazy-resolve gh path in spawnGh to avoid "gh CLI not found" ([ffd0fc9](https://github.com/debuglebowski/slayzone/commit/ffd0fc9))
- **worktrees:** Use FolderTree icon for worktree button ([f056081](https://github.com/debuglebowski/slayzone/commit/f056081))
- **worktrees:** Move View diff button inline with Pull/Push ([7897516](https://github.com/debuglebowski/slayzone/commit/7897516))
- **worktrees:** Remove fake "Up to date" nodes from commit graph + increase row spacing ([00a0d16](https://github.com/debuglebowski/slayzone/commit/00a0d16))
- Hardcode Discord invite + X URLs, remove unused env vars ([e15ef21](https://github.com/debuglebowski/slayzone/commit/e15ef21))
- **release:** Duplicate releaseDate key in latest-mac.yml ([a4d326a](https://github.com/debuglebowski/slayzone/commit/a4d326a))
- **terminal:** Bottom content clipped by FitAddon padding mismatch ([89b1e2f](https://github.com/debuglebowski/slayzone/commit/89b1e2f))
- **browser:** Use auto width w/ max-w-[50vw] for import URL dropdown ([62eac72](https://github.com/debuglebowski/slayzone/commit/62eac72))
- **website:** Match FAQ content width to docs page ([25fa944](https://github.com/debuglebowski/slayzone/commit/25fa944))
- **terminal:** Remove persisted shell override, fix bare name startup flags ([43396b9](https://github.com/debuglebowski/slayzone/commit/43396b9))
- **cli:** Use node:http for app notification, fix resetApp MCP port wipe ([33c6e59](https://github.com/debuglebowski/slayzone/commit/33c6e59))
- **worktrees:** Synthetic branches as dead-end dots, show origin/ refs, dashed local edges ([bb8e9fd](https://github.com/debuglebowski/slayzone/commit/bb8e9fd))
- **worktrees:** Synthetic branches as inline indicators on main track ([436a653](https://github.com/debuglebowski/slayzone/commit/436a653))
- **worktrees:** Header refactor, hooks ordering, dedup keys, infinity borderRadius ([df1c03b](https://github.com/debuglebowski/slayzone/commit/df1c03b))
- **task-browser:** Fix webview surface clipping under CSS transform ([4bd79d8](https://github.com/debuglebowski/slayzone/commit/4bd79d8))
- **task-browser:** Add dark background to multi-device grid ([6bc9a73](https://github.com/debuglebowski/slayzone/commit/6bc9a73))

### 💅 Refactors

- **worktrees:** Move status section above actions in general tab ([88d2ec7](https://github.com/debuglebowski/slayzone/commit/88d2ec7))
- **worktrees:** Simplify general tab — replace worktree card with "View worktree" button ([66b59cd](https://github.com/debuglebowski/slayzone/commit/66b59cd))
- **worktrees:** Consolidate General + Branch tabs into unified General tab ([0e3abde](https://github.com/debuglebowski/slayzone/commit/0e3abde))
- **worktrees:** Clean up General tab shared components ([c310608](https://github.com/debuglebowski/slayzone/commit/c310608))
- **worktrees:** Unify commit graph rendering + add local vs remote divergence ([1a84bdc](https://github.com/debuglebowski/slayzone/commit/1a84bdc))
- **settings:** Extract tab state from App.tsx into zustand store ([0e8958a](https://github.com/debuglebowski/slayzone/commit/0e8958a))
- **worktrees:** Convert PR create/link from tab views to dialogs ([c486d20](https://github.com/debuglebowski/slayzone/commit/c486d20))
- **settings:** Extract worktree settings into dedicated tab ([13b101d](https://github.com/debuglebowski/slayzone/commit/13b101d))
- **worktrees:** Move git-ref resolution to main process, fix branch column layout ([8480fb4](https://github.com/debuglebowski/slayzone/commit/8480fb4))
- **worktrees:** Rewrite collapsed view to preserve DAG topology, remove branch tips ([0a84cbb](https://github.com/debuglebowski/slayzone/commit/0a84cbb))
- **worktrees:** Extract useBranchGraph hook, move toolbar to title row ([f8f8e64](https://github.com/debuglebowski/slayzone/commit/f8f8e64))
- **worktrees:** Remove CommitTimeline component and rebase progress tracking ([f5fbb6f](https://github.com/debuglebowski/slayzone/commit/f5fbb6f))
- **worktrees:** Remove graph fetching from useConsolidatedGeneralData ([2bd7c5c](https://github.com/debuglebowski/slayzone/commit/2bd7c5c))
- **worktrees:** Simplify CommitGraphConfig, add includeTags prop ([7fefc98](https://github.com/debuglebowski/slayzone/commit/7fefc98))

### 🏡 Chore

- **task-browser:** Remove unused executeJavaScript from WebviewElement ([95b64d9](https://github.com/debuglebowski/slayzone/commit/95b64d9))

### ✅ Tests

- Update test fixtures for db param + new project fields ([799350f](https://github.com/debuglebowski/slayzone/commit/799350f))

### ❤️ Contributors

- Debuglebowski

## v0.3.0

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.2.6...v0.3.0)

### 🚀 Enhancements

- **worktrees:** Double git panel commit count from 20 to 40 ([512265a](https://github.com/debuglebowski/slayzone/commit/512265a))
- **worktrees:** Add git push/pull controls + remote URL to git panel ([7089b71](https://github.com/debuglebowski/slayzone/commit/7089b71))
- **usage:** Configurable rate-limit bars with custom provider support ([7ca8095](https://github.com/debuglebowski/slayzone/commit/7ca8095))
- **worktrees:** Commit list fills remaining space with min-height + internal scroll ([60af187](https://github.com/debuglebowski/slayzone/commit/60af187))
- **settings:** Per-view panel toggle config (home vs task) ([ee1fe5e](https://github.com/debuglebowski/slayzone/commit/ee1fe5e))
- **worktrees:** PR tab with create/link, comments timeline, markdown rendering ([8e0e1d4](https://github.com/debuglebowski/slayzone/commit/8e0e1d4))
- **worktrees:** Show PR number in pull request tab label ([89fb3c8](https://github.com/debuglebowski/slayzone/commit/89fb3c8))
- **worktrees:** PR tab overhaul — merge, diff, mermaid, comments, filters ([6fa4dc6](https://github.com/debuglebowski/slayzone/commit/6fa4dc6))
- **worktrees:** Enrich PR activity with commits, avatars, review files + pagination ([2dc7d2d](https://github.com/debuglebowski/slayzone/commit/2dc7d2d))
- **tabs:** Group task tabs by worktree with colored borders ([f02b604](https://github.com/debuglebowski/slayzone/commit/f02b604))
- **worktrees:** Add branch/worktree tabs with graph, actions, PR status ([ea5575b](https://github.com/debuglebowski/slayzone/commit/ea5575b))

### 🩹 Fixes

- **worktrees:** Handle already-deleted worktree path in removeWorktree ([935968d](https://github.com/debuglebowski/slayzone/commit/935968d))
- **e2e:** Stabilize test suite — renumber, isolate, fix race conditions ([faf8c94](https://github.com/debuglebowski/slayzone/commit/faf8c94))
- **worktrees:** Use opaque bg on sticky Staged/Unstaged headers ([9ce3d9c](https://github.com/debuglebowski/slayzone/commit/9ce3d9c))
- **projects:** Use app API for integrations flag instead of import.meta.env ([697faf6](https://github.com/debuglebowski/slayzone/commit/697faf6))
- **e2e:** Retry dialog dismiss in project settings test ([944baf9](https://github.com/debuglebowski/slayzone/commit/944baf9))
- **e2e:** Re-create integration tables after resetApp ([b648612](https://github.com/debuglebowski/slayzone/commit/b648612))
- **e2e:** Update test 46 for renamed Git panel and Editor dual-switch ([75fe3a4](https://github.com/debuglebowski/slayzone/commit/75fe3a4))
- **e2e:** Use dispatchEvent instead of click in Radix dialogs ([7c53ca2](https://github.com/debuglebowski/slayzone/commit/7c53ca2))
- **ui:** Prevent Radix Dialog outside-click dismiss in Playwright ([ad86cfb](https://github.com/debuglebowski/slayzone/commit/ad86cfb))
- **e2e:** Tighten timeouts, skip flaky MCP test, fix 51+55 ([f3159ae](https://github.com/debuglebowski/slayzone/commit/f3159ae))
- **e2e:** Optimize test speed — reduce retry loops and unnecessary waits (~100s saved) ([1c6df7b](https://github.com/debuglebowski/slayzone/commit/1c6df7b))
- **terminal:** Eliminate main-thread freezes from sync git operations ([aa3a0e9](https://github.com/debuglebowski/slayzone/commit/aa3a0e9))
- **e2e:** Bump timeouts for slow CLI tests after global timeout reduction ([c5abf53](https://github.com/debuglebowski/slayzone/commit/c5abf53))
- **ui:** Layout shift + xterm scrollbar leak on tab switch ([3d786cd](https://github.com/debuglebowski/slayzone/commit/3d786cd))
- **worktrees:** Collapse/expand all includes PR description in activity ([a6a8e62](https://github.com/debuglebowski/slayzone/commit/a6a8e62))
- **e2e:** Call resetApp in every test suite's beforeAll ([a789994](https://github.com/debuglebowski/slayzone/commit/a789994))
- **e2e:** Resolve 22 failing tests across tab isolation, toast overlay, and CLI connectivity ([f77783d](https://github.com/debuglebowski/slayzone/commit/f77783d))
- **worktrees:** Async gh-cli to stop blocking main thread ([e0866ff](https://github.com/debuglebowski/slayzone/commit/e0866ff))

### 💅 Refactors

- **settings:** Shorten AI Providers label to Providers ([5c55a44](https://github.com/debuglebowski/slayzone/commit/5c55a44))

### ❤️ Contributors

- Debuglebowski
- Jimmy Stridh ([@jimmystridh](https://github.com/jimmystridh))

## v0.2.6

[compare changes](https://github.com/debuglebowski/slayzone/compare/v0.2.5...v0.2.6)

### 🚀 Enhancements

- **ci:** Add Intel Mac build and Homebrew tap automation ([8035c14](https://github.com/debuglebowski/slayzone/commit/8035c14))
- **nix:** Add flake with pre-built binary wrapping ([3d22d44](https://github.com/debuglebowski/slayzone/commit/3d22d44))
- **test-panel:** Add test file discovery domain package ([70686d2](https://github.com/debuglebowski/slayzone/commit/70686d2))
- Add SQLite database backup system ([573dc08](https://github.com/debuglebowski/slayzone/commit/573dc08))
- **terminal:** Add terminal theme picker with 16 curated themes ([977c091](https://github.com/debuglebowski/slayzone/commit/977c091))
- **test-panel:** Add multi-label support, label/path grouping, deterministic sort ([04fa80d](https://github.com/debuglebowski/slayzone/commit/04fa80d))
- **test-panel:** Add file notes, move settings to project settings dialog ([5c141ab](https://github.com/debuglebowski/slayzone/commit/5c141ab))
- **integrations:** Bidirectional sync w/ external link in sync settings ([8078e51](https://github.com/debuglebowski/slayzone/commit/8078e51))
- **integrations:** Add repo selector to GitHub sync, run discovery on startup ([b448b61](https://github.com/debuglebowski/slayzone/commit/b448b61))

### 🩹 Fixes

- Use scoped electron-rebuild in postinstall ([81eefa1](https://github.com/debuglebowski/slayzone/commit/81eefa1))
- **ci:** Harden release asset dedup and exe filtering ([63498d7](https://github.com/debuglebowski/slayzone/commit/63498d7))
- **ci:** Exclude OpenConsole.exe from release assets ([be9221e](https://github.com/debuglebowski/slayzone/commit/be9221e))
- **ci:** Only include installer exe files in release assets ([f971f0e](https://github.com/debuglebowski/slayzone/commit/f971f0e))
- **ci:** Merge multi-arch auto-update manifests in bundle ([363d1ea](https://github.com/debuglebowski/slayzone/commit/363d1ea))
- **terminal:** Sync query responses + filter OSC to fix interactive CLI prompts ([972131e](https://github.com/debuglebowski/slayzone/commit/972131e))
- **terminal:** Add Ctrl+Shift+C/V for copy/paste on Linux/Windows ([7d1ff27](https://github.com/debuglebowski/slayzone/commit/7d1ff27))
- **usage:** Add caching + 429 backoff to prevent rate limiting ([1eefed1](https://github.com/debuglebowski/slayzone/commit/1eefed1))

### 💅 Refactors

- **test-panel:** Merge label mgmt into settings dialog w/ tabs ([847ffc2](https://github.com/debuglebowski/slayzone/commit/847ffc2))
- **test-panel:** Stacked card layout, fix save profile, add tooltips ([783008c](https://github.com/debuglebowski/slayzone/commit/783008c))

### 📖 Documentation

- Update install instructions and download links ([51bb2e1](https://github.com/debuglebowski/slayzone/commit/51bb2e1))
- Add e2e test isolation working notes ([d7eab12](https://github.com/debuglebowski/slayzone/commit/d7eab12))

### 🏡 Chore

- **settings:** Rename theme labels from Experimental to Beta ([28ac5b8](https://github.com/debuglebowski/slayzone/commit/28ac5b8))

### ❤️ Contributors

- Debuglebowski
- Mjacniacki
- Jimmy Stridh

## v0.2.5

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.2.4...v0.2.5)

### 🚀 Enhancements

- **terminal:** Make CCS its own terminal mode instead of global wrapper ([8092f10](https://github.com/debuglebowski/SlayZone/commit/8092f10))
- **onboarding:** Add getting started checklist popover ([519e826](https://github.com/debuglebowski/SlayZone/commit/519e826))
- **worktrees:** Add worktrees management sub-panel to kanban git panel ([be13b3d](https://github.com/debuglebowski/SlayZone/commit/be13b3d))
- **integrations:** Add project-scoped setup and GitHub sync workflows ([59a0a4e](https://github.com/debuglebowski/SlayZone/commit/59a0a4e))
- **ui:** Brighter border on modals ([bbdcbd0](https://github.com/debuglebowski/SlayZone/commit/bbdcbd0))
- **ai-config:** Make context manager sync state explicit and manual ([af40784](https://github.com/debuglebowski/SlayZone/commit/af40784))
- **terminal:** Implement custom AI providers and modular settings UI ([e049fd4](https://github.com/debuglebowski/SlayZone/commit/e049fd4))
- **integrations:** Refine project sync UX and move working notes ([edb7fa9](https://github.com/debuglebowski/SlayZone/commit/edb7fa9))
- **terminal:** Focus terminal on tab switch ([5a3bde2](https://github.com/debuglebowski/SlayZone/commit/5a3bde2))
- **ai-config:** Add skill validation and global section deep-linking ([f107cbb](https://github.com/debuglebowski/SlayZone/commit/f107cbb))
- **terminal:** Imperative ref focus arch + visibility-hidden tabs + isActive gating ([b236943](https://github.com/debuglebowski/SlayZone/commit/b236943))
- **terminal:** Unified template commands, detection engine dropdown, remove codeMode ([651d765](https://github.com/debuglebowski/SlayZone/commit/651d765))
- **integrations:** Github/linear integration setup ([f68c584](https://github.com/debuglebowski/SlayZone/commit/f68c584))
- **task:** Task type changes + handler updates ([3d63f5d](https://github.com/debuglebowski/SlayZone/commit/3d63f5d))
- **integrations:** Add status-sync module ([0adbebb](https://github.com/debuglebowski/SlayZone/commit/0adbebb))
- **sidebar:** Add attention badges on project blobs ([ae45fc8](https://github.com/debuglebowski/SlayZone/commit/ae45fc8))

### 🩹 Fixes

- **task-terminals:** Focus terminal after creating a task ([653aa6f](https://github.com/debuglebowski/SlayZone/commit/653aa6f))
- **leaderboard:** Harden github oauth redirect flow ([2758ff3](https://github.com/debuglebowski/SlayZone/commit/2758ff3))
- **ai-config:** Enforce frontmatter validation status semantics ([996d4ee](https://github.com/debuglebowski/SlayZone/commit/996d4ee))
- **ai-config:** Require explicit frontmatter for skill sync ([c1d8202](https://github.com/debuglebowski/SlayZone/commit/c1d8202))
- **e2e:** Stabilize flaky settings and terminal mode flows ([1bc04f6](https://github.com/debuglebowski/SlayZone/commit/1bc04f6))
- **ai-config:** Correct skill frontmatter validation and repair stale metadata ([642d2e5](https://github.com/debuglebowski/SlayZone/commit/642d2e5))
- **file-editor:** Handle missing subdirectories in readDir ([ad043c6](https://github.com/debuglebowski/SlayZone/commit/ad043c6))
- **tutorial:** Update settings sidebar tabs to match current UI ([1488bc8](https://github.com/debuglebowski/SlayZone/commit/1488bc8))
- **task-terminals:** Handle unknown terminal modes gracefully ([1882d2a](https://github.com/debuglebowski/SlayZone/commit/1882d2a))
- **ci:** Gate publish releases on convex deploy ([38c4554](https://github.com/debuglebowski/SlayZone/commit/38c4554))
- **terminal:** Add missing enabled placeholder in terminalModes:create INSERT ([e84340c](https://github.com/debuglebowski/SlayZone/commit/e84340c))
- **worktrees:** Conflict view + worktrees tab fixes ([e15737a](https://github.com/debuglebowski/SlayZone/commit/e15737a))
- **task:** Revert terminal_mode to non-nullable, remove unused vars ([8f03673](https://github.com/debuglebowski/SlayZone/commit/8f03673))
- **tabs:** Use transparent border on inactive tabs to prevent layout shift ([10de737](https://github.com/debuglebowski/SlayZone/commit/10de737))
- **task:** Stop terminal reinit when conversation ID is saved back ([34320bb](https://github.com/debuglebowski/SlayZone/commit/34320bb))
- **release:** Harden prod transition before release ([dada5da](https://github.com/debuglebowski/SlayZone/commit/dada5da))
- **app:** Remove dev guard from integration onboarding flow ([bf19278](https://github.com/debuglebowski/SlayZone/commit/bf19278))

### 💅 Refactors

- **onboarding:** Centralize checklist state ([87194e4](https://github.com/debuglebowski/SlayZone/commit/87194e4))
- **ai-config:** Unify context sync view model and e2e helpers ([fd05813](https://github.com/debuglebowski/SlayZone/commit/fd05813))
- **terminal:** Remove terminal from BuiltinTerminalMode, clean up utils ([330c03f](https://github.com/debuglebowski/SlayZone/commit/330c03f))

### 📖 Documentation

- Distribution rollout notes ([845228a](https://github.com/debuglebowski/SlayZone/commit/845228a))

### 🏡 Chore

- **terminal:** Rename CCS display to "CCS - Claude Code", reorder in selector ([c391e62](https://github.com/debuglebowski/SlayZone/commit/c391e62))
- **agent-config:** Sync assistant skill metadata ([cc1830c](https://github.com/debuglebowski/SlayZone/commit/cc1830c))
- **app:** Migrations, mcp-server, preload updates ([ec11103](https://github.com/debuglebowski/SlayZone/commit/ec11103))
- **diagnostics:** Remove unused code ([92aa242](https://github.com/debuglebowski/SlayZone/commit/92aa242))

### ✅ Tests

- **e2e:** Stabilize execution context settings flow ([f72a44c](https://github.com/debuglebowski/SlayZone/commit/f72a44c))
- **e2e:** Await async PTY buffer in readFullBuffer ([8f27350](https://github.com/debuglebowski/SlayZone/commit/8f27350))
- **integrations:** Update connection and provider-clearing coverage ([22a6061](https://github.com/debuglebowski/SlayZone/commit/22a6061))
- **e2e:** Stabilize core navigation and keyboard panel flows ([fcab339](https://github.com/debuglebowski/SlayZone/commit/fcab339))
- **e2e:** Stabilize git browser editor and worktree flows ([fa531b7](https://github.com/debuglebowski/SlayZone/commit/fa531b7))
- **e2e:** Stabilize terminal session and cli coverage ([b77b4fe](https://github.com/debuglebowski/SlayZone/commit/b77b4fe))
- **task:** Add testid to region selector overlay ([618306f](https://github.com/debuglebowski/SlayZone/commit/618306f))
- Update e2e specs + attention tasks test ([140b33e](https://github.com/debuglebowski/SlayZone/commit/140b33e))
- **app:** Stabilize e2e flakes in settings and terminal flows ([cc1faf5](https://github.com/debuglebowski/SlayZone/commit/cc1faf5))
- **app:** Document skip and fixme rationale in e2e specs ([85ec458](https://github.com/debuglebowski/SlayZone/commit/85ec458))
- **app:** Re-enable and stabilize projects and branch-switch e2e ([547786d](https://github.com/debuglebowski/SlayZone/commit/547786d))

### ❤️ Contributors

- Debuglebowski

## v0.2.4

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.2.3...v0.2.4)

### 🚀 Enhancements

- **ccs:** Use -c flag for shell spawn, style settings section ([d4a0ea5](https://github.com/debuglebowski/SlayZone/commit/d4a0ea5))
- **settings:** Drill-down navigation for panel config ([0ba8aad](https://github.com/debuglebowski/SlayZone/commit/0ba8aad))
- **telemetry:** Track onboarding funnel, page views, panel usage ([7532fd0](https://github.com/debuglebowski/SlayZone/commit/7532fd0))
- **settings:** Panel config for editor, diff, terminal, browser ([2564119](https://github.com/debuglebowski/SlayZone/commit/2564119))

### 🩹 Fixes

- Text selection invisible in dark mode ([ef60f85](https://github.com/debuglebowski/SlayZone/commit/ef60f85))

### ❤️ Contributors

- Debuglebowski

## v0.2.3

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.2.2...v0.2.3)

### 🚀 Enhancements

- **ccs:** CCS integration with profile dropdown ([7f03312](https://github.com/debuglebowski/SlayZone/commit/7f03312))
- **projects:** Execution context (host/docker/ssh) ([8910a0e](https://github.com/debuglebowski/SlayZone/commit/8910a0e))

### ❤️ Contributors

- Debuglebowski

## v0.2.2

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.2.1...v0.2.2)

### 🩹 Fixes

- **undo:** Use functional updater in completion undo to avoid stale task snapshot ([358caad](https://github.com/debuglebowski/SlayZone/commit/358caad))
- **test-utils:** Add missing better-sqlite3 dep for typecheck ([98974a9](https://github.com/debuglebowski/SlayZone/commit/98974a9))
- **typecheck:** Replace import.meta.env.DEV with false in domain packages ([b2fa65d](https://github.com/debuglebowski/SlayZone/commit/b2fa65d))
- **types:** Add ImportMeta.env types to shared global.d.ts ([fe1fe0a](https://github.com/debuglebowski/SlayZone/commit/fe1fe0a))
- **task:** Kill task processes on archive/purge ([323d735](https://github.com/debuglebowski/SlayZone/commit/323d735))

### ❤️ Contributors

- Debuglebowski

## v0.2.1

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.2.0...v0.2.1)

### 🚀 Enhancements

- **ui:** Add IconButton with required aria-label, migrate all icon buttons ([7721d22](https://github.com/debuglebowski/SlayZone/commit/7721d22))
- **worktrees:** .slay/worktree-setup.sh convention + source branch ([94ac2e0](https://github.com/debuglebowski/SlayZone/commit/94ac2e0))
- Undo/redo system for task mutations ([ba4e8b6](https://github.com/debuglebowski/SlayZone/commit/ba4e8b6))
- **settings:** Light/dark/system theme selector + light theme polish ([dc2c269](https://github.com/debuglebowski/SlayZone/commit/dc2c269))
- **task:** Add Settings panel header matching other panel headers ([acfd862](https://github.com/debuglebowski/SlayZone/commit/acfd862))

### 🩹 Fixes

- **cli:** Cross-platform esbuild build script ([fc9897e](https://github.com/debuglebowski/SlayZone/commit/fc9897e))
- **terminal:** Auto-detect Codex session ID from disk ([fddb4d0](https://github.com/debuglebowski/SlayZone/commit/fddb4d0))
- **worktrees:** Strip "Command failed" prefix from execGit errors ([4ad5ef6](https://github.com/debuglebowski/SlayZone/commit/4ad5ef6))
- **db:** Make v51 migration idempotent for drifted DBs ([ce306e7](https://github.com/debuglebowski/SlayZone/commit/ce306e7))

### 💅 Refactors

- **ai-config:** Extract shared sync components, fix sync bugs, improve nav ([cd1e02c](https://github.com/debuglebowski/SlayZone/commit/cd1e02c))

### 🏡 Chore

- **ci:** Add typecheck + build CI workflow, gate releases on typecheck ([fafffb8](https://github.com/debuglebowski/SlayZone/commit/fafffb8))

### ✅ Tests

- **db:** Add worktree source branch migration test ([ca9e430](https://github.com/debuglebowski/SlayZone/commit/ca9e430))

### ❤️ Contributors

- Debuglebowski

## v0.2.0

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.69...v0.2.0)

### 🚀 Enhancements

- Auto-switch project when activating task tab ([bbeb01e](https://github.com/debuglebowski/SlayZone/commit/bbeb01e))
- Cmd+R reloads browser webview when focused ([2579a57](https://github.com/debuglebowski/SlayZone/commit/2579a57))
- **cli:** Browser control via `slay tasks browser` commands ([bf89238](https://github.com/debuglebowski/SlayZone/commit/bf89238))
- Implement customizable task status workflows ([c7d059e](https://github.com/debuglebowski/SlayZone/commit/c7d059e))
- Stage/unstage folders in git diff panel ([6933377](https://github.com/debuglebowski/SlayZone/commit/6933377))
- Add discard button to unstaged folder rows ([78822fc](https://github.com/debuglebowski/SlayZone/commit/78822fc))
- Allow discarding untracked files via git clean ([26bcbd0](https://github.com/debuglebowski/SlayZone/commit/26bcbd0))
- **website:** Comparison page, glitter waterfall, mobile responsive ([6ecfd4e](https://github.com/debuglebowski/SlayZone/commit/6ecfd4e))
- Gate context manager behind dev flag ([d084346](https://github.com/debuglebowski/SlayZone/commit/d084346))
- **ai-config:** Harden sync behavior and provider capabilities ([c0318b2](https://github.com/debuglebowski/SlayZone/commit/c0318b2))
- **ai-config:** Add flat project context manager and files view ([4b117e2](https://github.com/debuglebowski/SlayZone/commit/4b117e2))
- **tasks:** Support project-defined status semantics ([0f7d246](https://github.com/debuglebowski/SlayZone/commit/0f7d246))
- **notifications:** Group attention tasks by project status labels ([2dd25e2](https://github.com/debuglebowski/SlayZone/commit/2dd25e2))
- **settings:** Load and persist renderer theme preference ([7e6cef4](https://github.com/debuglebowski/SlayZone/commit/7e6cef4))
- **website:** Easter eggs + 404 terminal page ([c776524](https://github.com/debuglebowski/SlayZone/commit/c776524))
- **cli:** Add projects create with auto path creation ([288a2d0](https://github.com/debuglebowski/SlayZone/commit/288a2d0))
- **website:** Developer Suffering Index benchmark section ([373c386](https://github.com/debuglebowski/SlayZone/commit/373c386))
- **ai-config:** Context manager overhaul — remove commands, inline diff, manual sync ([4323c9a](https://github.com/debuglebowski/SlayZone/commit/4323c9a))
- **processes:** Scope processes per project instead of global ([4bf0a6e](https://github.com/debuglebowski/SlayZone/commit/4bf0a6e))
- **worktrees:** Confirmation modals for git diff destructive actions ([53382d6](https://github.com/debuglebowski/SlayZone/commit/53382d6))
- **ai-config:** Per-provider skill file sync + e2e tests ([deeca01](https://github.com/debuglebowski/SlayZone/commit/deeca01))

### 🩹 Fixes

- **usage:** Actionable error messages in rate-limit popover ([4ce4da3](https://github.com/debuglebowski/SlayZone/commit/4ce4da3))
- Cmd+R reloads app when browser panel not focused ([73065ad](https://github.com/debuglebowski/SlayZone/commit/73065ad))
- Align kanban status order with workflow categories ([269c884](https://github.com/debuglebowski/SlayZone/commit/269c884))
- **main:** Support node runtime fallbacks for credentials and diagnostics ([2b74e52](https://github.com/debuglebowski/SlayZone/commit/2b74e52))
- **ai-config:** Normalize skill sync paths across providers ([36c2d92](https://github.com/debuglebowski/SlayZone/commit/36c2d92))
- Add vite/client and node types to tsconfig.base ([42ad28a](https://github.com/debuglebowski/SlayZone/commit/42ad28a))
- **leaderboard:** Guard useQuery behind ConvexProvider check ([083ed01](https://github.com/debuglebowski/SlayZone/commit/083ed01))
- **website:** Move benchmark footnote below card ([2714bf2](https://github.com/debuglebowski/SlayZone/commit/2714bf2))
- **processes:** Ignore stale exit events on restart ([d2e6999](https://github.com/debuglebowski/SlayZone/commit/d2e6999))
- **browser:** Stale ref race losing non-main tab URLs ([8c97b62](https://github.com/debuglebowski/SlayZone/commit/8c97b62))
- **terminal:** Auto-detect Codex session ID from disk ([c83aa6b](https://github.com/debuglebowski/SlayZone/commit/c83aa6b))

### 💅 Refactors

- **settings:** Reorder global settings tabs by usage frequency ([cac7cf4](https://github.com/debuglebowski/SlayZone/commit/cac7cf4))
- **tasks:** Per-view-mode filter/display persistence ([053e6fa](https://github.com/debuglebowski/SlayZone/commit/053e6fa))
- **tasks:** Remove filter pills, auto-width filter popover ([58c73d6](https://github.com/debuglebowski/SlayZone/commit/58c73d6))
- **website:** Partials build system to eliminate HTML duplication ([06cc10f](https://github.com/debuglebowski/SlayZone/commit/06cc10f))

### 📖 Documentation

- Branch tab concept for git panel ([2db6631](https://github.com/debuglebowski/SlayZone/commit/2db6631))
- **comparison:** Expand devin research and update matrix ([8a2db1d](https://github.com/debuglebowski/SlayZone/commit/8a2db1d))
- **comparison:** Expand competitor evaluations and update website matrix ([5a53a58](https://github.com/debuglebowski/SlayZone/commit/5a53a58))
- Overhaul website and comprehensive usage guide ([6c3b0e9](https://github.com/debuglebowski/SlayZone/commit/6c3b0e9))

### 🏡 Chore

- Update pnpm-lock.yaml ([25f46dc](https://github.com/debuglebowski/SlayZone/commit/25f46dc))
- Add skills, remove stale config files ([c5a0ba3](https://github.com/debuglebowski/SlayZone/commit/c5a0ba3))
- Pin packageManager, refresh lockfile ([b6ad7cc](https://github.com/debuglebowski/SlayZone/commit/b6ad7cc))
- **settings:** Add tab titles and concise descriptions ([43698c7](https://github.com/debuglebowski/SlayZone/commit/43698c7))
- **db:** Add ai-config migrations and slug migration test ([1f8aa8f](https://github.com/debuglebowski/SlayZone/commit/1f8aa8f))
- **labels:** Remove CLI suffix from codex and gemini names ([c79e667](https://github.com/debuglebowski/SlayZone/commit/c79e667))
- Tidy minor comments and dependency ordering ([9ad3d10](https://github.com/debuglebowski/SlayZone/commit/9ad3d10))
- **ui:** Add diff dependency ([e6c14c8](https://github.com/debuglebowski/SlayZone/commit/e6c14c8))

### ✅ Tests

- **e2e:** Cover context manager sync workflows ([7e0c4ec](https://github.com/debuglebowski/SlayZone/commit/7e0c4ec))
- **e2e:** Align project flows with single-project selection ([29d36fe](https://github.com/debuglebowski/SlayZone/commit/29d36fe))
- **worktrees:** Replace hardcoded user paths with generic fixtures ([4c47cac](https://github.com/debuglebowski/SlayZone/commit/4c47cac))

### 🎨 Styles

- Polish task statuses settings visuals ([7232b35](https://github.com/debuglebowski/SlayZone/commit/7232b35))
- Change panel focus shadow from orange to white ([63e2813](https://github.com/debuglebowski/SlayZone/commit/63e2813))

### ❤️ Contributors

- Debuglebowski

## v0.1.69

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.68...v0.1.69)

### 🚀 Enhancements

- **onboarding:** Add data responsibility disclaimer + refine analytics copy ([ca5eaf8](https://github.com/debuglebowski/SlayZone/commit/ca5eaf8))
- **worktrees:** Improve git diff empty states ([8222ced](https://github.com/debuglebowski/SlayZone/commit/8222ced))
- **worktrees:** Add Initialize Git empty state to ProjectGeneralTab ([33cb442](https://github.com/debuglebowski/SlayZone/commit/33cb442))
- **home:** Panel shortcuts + Cmd+G/Shift+G like task ([9c74a28](https://github.com/debuglebowski/SlayZone/commit/9c74a28))
- Project color tint on tabs, task detail, and kanban ([f5a3a86](https://github.com/debuglebowski/SlayZone/commit/f5a3a86))
- **startup:** Parallel splash + populated app on show ([8bb3b0a](https://github.com/debuglebowski/SlayZone/commit/8bb3b0a))
- **browser:** Per-tab theme toggle (system/dark/light) ([2c96d2f](https://github.com/debuglebowski/SlayZone/commit/2c96d2f))
- **settings:** Appearance tab with font sizes + reduce motion ([485d163](https://github.com/debuglebowski/SlayZone/commit/485d163))
- **sidebar:** Prefer capital letters for project abbreviations ([7854647](https://github.com/debuglebowski/SlayZone/commit/7854647))
- **settings:** Labs tab with leaderboard toggle ([13c7ee7](https://github.com/debuglebowski/SlayZone/commit/13c7ee7))
- **updater:** Periodic update check every 4 hours ([03cadf0](https://github.com/debuglebowski/SlayZone/commit/03cadf0))
- In-app changelog modal with auto-open on version upgrade ([795b30e](https://github.com/debuglebowski/SlayZone/commit/795b30e))
- Tutorial animation modal replacing driver.js ([1c842df](https://github.com/debuglebowski/SlayZone/commit/1c842df))
- **browser:** Add hard reload and reload context menu ([e5d006c](https://github.com/debuglebowski/SlayZone/commit/e5d006c))
- **usage:** Configurable inline usage bars via pin toggles ([3990f54](https://github.com/debuglebowski/SlayZone/commit/3990f54))
- **file-editor:** Global search across project files ([43f4b34](https://github.com/debuglebowski/SlayZone/commit/43f4b34))
- **notifications:** Add count badge to bell icon ([13eeb36](https://github.com/debuglebowski/SlayZone/commit/13eeb36))
- **terminal:** Click active terminal in popover to navigate to task ([f55e763](https://github.com/debuglebowski/SlayZone/commit/f55e763))
- **onboarding:** Show tour prompt to existing users on upgrade ([7ddf3d8](https://github.com/debuglebowski/SlayZone/commit/7ddf3d8))
- Add Cmd+P and Cmd+Shift+F shortcuts to home tab ([266640d](https://github.com/debuglebowski/SlayZone/commit/266640d))
- **task:** Focus and select title on temp-to-task conversion ([50089ec](https://github.com/debuglebowski/SlayZone/commit/50089ec))
- **web-panels:** Add per-panel desktop handoff policy and config migration ([28c47bf](https://github.com/debuglebowski/SlayZone/commit/28c47bf))

### 🩹 Fixes

- **terminal:** Use platform-appropriate command syntax on Windows ([f74c338](https://github.com/debuglebowski/SlayZone/commit/f74c338))
- **home:** Stable panel toggle layout + disabled states ([afc813f](https://github.com/debuglebowski/SlayZone/commit/afc813f))
- **worktrees:** Replace FileSlash with FileMinus (lucide-react) ([292f882](https://github.com/debuglebowski/SlayZone/commit/292f882))
- **sidebar:** Rename Tutorial tooltip to Onboarding ([1ae07de](https://github.com/debuglebowski/SlayZone/commit/1ae07de))
- **integrations:** Use correct GraphQL query to list projects by team in Linear ([36174a6](https://github.com/debuglebowski/SlayZone/commit/36174a6))
- **windows:** Stabilize shell, env, and git for win32 ([a9ca6f7](https://github.com/debuglebowski/SlayZone/commit/a9ca6f7))
- **leaderboard:** Self-guard Convex hooks, remove prop-threading ([c2ee734](https://github.com/debuglebowski/SlayZone/commit/c2ee734))
- **renderer:** Enable window dragging from tab bar area ([71c886f](https://github.com/debuglebowski/SlayZone/commit/71c886f))
- **file-editor:** Cmd+Shift+F opens editor panel before toggling search ([e72f2ca](https://github.com/debuglebowski/SlayZone/commit/e72f2ca))
- **sidebar:** Update tour, changelog, onboarding icons ([b1dd585](https://github.com/debuglebowski/SlayZone/commit/b1dd585))
- **ui:** Add spacing between usage bars and header buttons ([af34d1d](https://github.com/debuglebowski/SlayZone/commit/af34d1d))
- **ui:** Fix JSX comment syntax in TabBar return ([f1d2ef0](https://github.com/debuglebowski/SlayZone/commit/f1d2ef0))
- Deduplicate zod via pnpm override ([19f8289](https://github.com/debuglebowski/SlayZone/commit/19f8289))
- **ui:** Fix TS errors in NotificationPopover and SceneGit ([81c86b4](https://github.com/debuglebowski/SlayZone/commit/81c86b4))
- **handoff:** Block encoded + loopback desktop handoff paths ([1cba6b4](https://github.com/debuglebowski/SlayZone/commit/1cba6b4))

### 💅 Refactors

- Remove device emulation from web panels ([a539f84](https://github.com/debuglebowski/SlayZone/commit/a539f84))
- **usage:** Pin toggles as sole inline bar control, enforce min 1 ([869b846](https://github.com/debuglebowski/SlayZone/commit/869b846))
- Extract postinstall into script file ([c99354d](https://github.com/debuglebowski/SlayZone/commit/c99354d))
- **app:** Unify webview desktop-handoff hardening script ([122c74f](https://github.com/debuglebowski/SlayZone/commit/122c74f))

### 📖 Documentation

- Make star history image full width ([18b1c81](https://github.com/debuglebowski/SlayZone/commit/18b1c81))

### 🏡 Chore

- Add Apache 2.0 license ([8bab2bf](https://github.com/debuglebowski/SlayZone/commit/8bab2bf))
- Add react-icons dependency ([01837d5](https://github.com/debuglebowski/SlayZone/commit/01837d5))
- **e2e:** Harden fixture sidebar and settings click helpers ([82dc769](https://github.com/debuglebowski/SlayZone/commit/82dc769))

### ✅ Tests

- **handoff:** Add unit and e2e coverage for routing behavior ([250b8b3](https://github.com/debuglebowski/SlayZone/commit/250b8b3))

### ❤️ Contributors

- Debuglebowski
- Arvidsson-geins
- David Gundry

## v0.1.62...v0.1.68

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.62...v0.1.68)

### 🚀 Enhancements

- **cli:** Add slay CLI with DB watcher and install UI ([4345619](https://github.com/debuglebowski/SlayZone/commit/4345619))
- **cli:** Add update, archive, delete, open, projects list ([a73d5e0](https://github.com/debuglebowski/SlayZone/commit/a73d5e0))
- **cli:** Add processes list and logs commands ([5f4608f](https://github.com/debuglebowski/SlayZone/commit/5f4608f))
- **app:** Allow multiple global panels active simultaneously ([a051b2a](https://github.com/debuglebowski/SlayZone/commit/a051b2a))
- **cli:** Add subtasks, search, kill, follow, completions + auto-scoping ([e011d2a](https://github.com/debuglebowski/SlayZone/commit/e011d2a))
- **diagnostics:** Separate diagnostics DB to avoid watchDatabase conflicts ([de75eff](https://github.com/debuglebowski/SlayZone/commit/de75eff))
- **app:** Multi-panel home tab, ResizeHandle cleanup, PTY dispose on exit ([6b35695](https://github.com/debuglebowski/SlayZone/commit/6b35695))
- **ui:** Add tooltips to panels, settings, and task controls ([b771e70](https://github.com/debuglebowski/SlayZone/commit/b771e70))

### 🩹 Fixes

- **cli:** Replace watchDatabase polling with REST notify ([b33ab51](https://github.com/debuglebowski/SlayZone/commit/b33ab51))
- **app:** Dynamic remote-debug port, mcp port try-catch, rm stale watchDatabase comments ([9a6be73](https://github.com/debuglebowski/SlayZone/commit/9a6be73))
- **ui:** Uniform h-10 panel headers, add border-border + bg-surface-1 ([58ccba4](https://github.com/debuglebowski/SlayZone/commit/58ccba4))
- **ci:** Use random keychain password to unblock codesign ([42508fc](https://github.com/debuglebowski/SlayZone/commit/42508fc))
- **ci:** Use CSC_LINK for signing, add hardenedRuntime ([94b138f](https://github.com/debuglebowski/SlayZone/commit/94b138f))
- **ci:** Fix YAML indentation ([e930817](https://github.com/debuglebowski/SlayZone/commit/e930817))
- **ci:** Restore proper keychain setup with random password + partition list ([001cb30](https://github.com/debuglebowski/SlayZone/commit/001cb30))
- **ci:** Add 30min timeout to package and publish step ([b9c77b7](https://github.com/debuglebowski/SlayZone/commit/b9c77b7))
- Restore workspace deps accidentally stripped during local test ([1a03e16](https://github.com/debuglebowski/SlayZone/commit/1a03e16))

### 💅 Refactors

- **worktrees:** Unify home+task git panels, share panel sizes ([f04d218](https://github.com/debuglebowski/SlayZone/commit/f04d218))

### 🏡 Chore

- Add macOS code signing and notarization ([3714c06](https://github.com/debuglebowski/SlayZone/commit/3714c06))
- Build CLI in CI, fix notarize config ([e640607](https://github.com/debuglebowski/SlayZone/commit/e640607))
- Update lockfile for v0.1.67 ([1d72550](https://github.com/debuglebowski/SlayZone/commit/1d72550))
- Disable notarization until Apple clears new account queue ([317548f](https://github.com/debuglebowski/SlayZone/commit/317548f))

### ❤️ Contributors

- Debuglebowski

## v0.1.62...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.62...main)

### 🚀 Enhancements

- **cli:** Add slay CLI with DB watcher and install UI ([4345619](https://github.com/debuglebowski/SlayZone/commit/4345619))
- **cli:** Add update, archive, delete, open, projects list ([a73d5e0](https://github.com/debuglebowski/SlayZone/commit/a73d5e0))
- **cli:** Add processes list and logs commands ([5f4608f](https://github.com/debuglebowski/SlayZone/commit/5f4608f))
- **app:** Allow multiple global panels active simultaneously ([a051b2a](https://github.com/debuglebowski/SlayZone/commit/a051b2a))
- **cli:** Add subtasks, search, kill, follow, completions + auto-scoping ([e011d2a](https://github.com/debuglebowski/SlayZone/commit/e011d2a))
- **diagnostics:** Separate diagnostics DB to avoid watchDatabase conflicts ([de75eff](https://github.com/debuglebowski/SlayZone/commit/de75eff))
- **app:** Multi-panel home tab, ResizeHandle cleanup, PTY dispose on exit ([6b35695](https://github.com/debuglebowski/SlayZone/commit/6b35695))
- **ui:** Add tooltips to panels, settings, and task controls ([b771e70](https://github.com/debuglebowski/SlayZone/commit/b771e70))

### 🩹 Fixes

- **cli:** Replace watchDatabase polling with REST notify ([b33ab51](https://github.com/debuglebowski/SlayZone/commit/b33ab51))
- **app:** Dynamic remote-debug port, mcp port try-catch, rm stale watchDatabase comments ([9a6be73](https://github.com/debuglebowski/SlayZone/commit/9a6be73))

### 💅 Refactors

- **worktrees:** Unify home+task git panels, share panel sizes ([f04d218](https://github.com/debuglebowski/SlayZone/commit/f04d218))

### 🏡 Chore

- Add macOS code signing and notarization ([3714c06](https://github.com/debuglebowski/SlayZone/commit/3714c06))

### ❤️ Contributors

- Debuglebowski




## v0.1.61...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.61...main)

### 🩹 Fixes

- **ci:** Commit convex _generated types for build typecheck ([7cbd9e6](https://github.com/debuglebowski/SlayZone/commit/7cbd9e6))

### ❤️ Contributors

- Debuglebowski




## v0.1.60...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.60...main)

### 🩹 Fixes

- **ci:** Add @types/node to root and convex tsconfig for process.env ([2c3728f](https://github.com/debuglebowski/SlayZone/commit/2c3728f))

### ❤️ Contributors

- Debuglebowski




## v0.1.59...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.59...main)

### 🩹 Fixes

- **ci:** Add @auth/core to root deps for convex deploy ([920eea1](https://github.com/debuglebowski/SlayZone/commit/920eea1))

### ❤️ Contributors

- Debuglebowski




## v0.1.58...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.58...main)

### 🩹 Fixes

- **ci:** Add @convex-dev/auth to root deps for convex deploy ([931caff](https://github.com/debuglebowski/SlayZone/commit/931caff))

### ❤️ Contributors

- Debuglebowski




## v0.1.57...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.57...main)

### 🩹 Fixes

- **ci:** Remove --prod flag from convex deploy ([84d2394](https://github.com/debuglebowski/SlayZone/commit/84d2394))

### ❤️ Contributors

- Debuglebowski




## v0.1.56...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.56...main)

### 🚀 Enhancements

- **mcp:** Add get_current_task_id and create_subtask tools ([1796cfc](https://github.com/debuglebowski/SlayZone/commit/1796cfc))
- **telemetry:** Make heartbeat foreground-aware and add active-time background event ([1a2bd62](https://github.com/debuglebowski/SlayZone/commit/1a2bd62))
- **task:** Add Processes panel for background process management ([422d3b0](https://github.com/debuglebowski/SlayZone/commit/422d3b0))
- **leaderboard:** Daily stats pipeline with ccusage + real Convex queries ([a4bed40](https://github.com/debuglebowski/SlayZone/commit/a4bed40))
- **task:** Processes panel UI polish + global/task scope toggle ([5945524](https://github.com/debuglebowski/SlayZone/commit/5945524))
- **leaderboard:** Show best rank on leaderboard tab badge ([7c50a89](https://github.com/debuglebowski/SlayZone/commit/7c50a89))
- **browser:** Inline Chromium DevTools panel ([1648428](https://github.com/debuglebowski/SlayZone/commit/1648428))
- **browser:** Highlight DevTools button when panel is open ([f023138](https://github.com/debuglebowski/SlayZone/commit/f023138))
- **processes:** Persistent processes with improved UI ([b86d987](https://github.com/debuglebowski/SlayZone/commit/b86d987))
- **processes:** Add ⌘O shortcut for processes panel; panel focus glow ([989e84f](https://github.com/debuglebowski/SlayZone/commit/989e84f))
- **ui:** Focused panel glow + borders ([9bd89b8](https://github.com/debuglebowski/SlayZone/commit/9bd89b8))
- **convex:** ForgetMe, path aliases, CSP github.com, gitignore ([fe89e5a](https://github.com/debuglebowski/SlayZone/commit/fe89e5a))
- **terminal:** Implement codex detectError ([0341906](https://github.com/debuglebowski/SlayZone/commit/0341906))
- **worktrees:** Show keyboard shortcuts on git panel tabs ([82a80c7](https://github.com/debuglebowski/SlayZone/commit/82a80c7))
- **ui:** Hide panel glow when only one panel visible ([9221bb1](https://github.com/debuglebowski/SlayZone/commit/9221bb1))

### 🩹 Fixes

- **browser:** Harden inline DevTools stability ([eaf49b7](https://github.com/debuglebowski/SlayZone/commit/eaf49b7))
- **ci:** Pipe jwt/jwks via stdin to avoid multiline CLI parse error ([114c537](https://github.com/debuglebowski/SlayZone/commit/114c537))
- **browser:** Minimize DevTools resize handle ([ac65e81](https://github.com/debuglebowski/SlayZone/commit/ac65e81))
- **leaderboard:** Npx ccusage, skip zero-token days, dev-only rank query ([c2b83a0](https://github.com/debuglebowski/SlayZone/commit/c2b83a0))
- **browser:** Remove native DevTools window button ([6725cd0](https://github.com/debuglebowski/SlayZone/commit/6725cd0))
- **browser:** Use Bug icon for DevTools toggle button ([297cb4c](https://github.com/debuglebowski/SlayZone/commit/297cb4c))
- **browser:** Reorder toolbar buttons to Import, Responsive, Select, DevTools ([c8f0962](https://github.com/debuglebowski/SlayZone/commit/c8f0962))
- **browser:** Remove did-navigate verification from popup suppression ([56a9504](https://github.com/debuglebowski/SlayZone/commit/56a9504))
- **browser:** Remove pre-warm to eliminate startup popup ([0e6edcb](https://github.com/debuglebowski/SlayZone/commit/0e6edcb))
- **browser:** Restore pre-warm and fix suppressPopup cleanup timing ([552975a](https://github.com/debuglebowski/SlayZone/commit/552975a))
- **terminal:** Prevent garbage injection from escape sequence responses ([ab08bd1](https://github.com/debuglebowski/SlayZone/commit/ab08bd1))

### 💅 Refactors

- **browser:** Clean up inline DevTools main process code ([927b103](https://github.com/debuglebowski/SlayZone/commit/927b103))
- **browser:** Improve DevTools sustainability ([be32c16](https://github.com/debuglebowski/SlayZone/commit/be32c16))

### 🏡 Chore

- Restore previously staged non-telemetry changes ([88d8ce0](https://github.com/debuglebowski/SlayZone/commit/88d8ce0))
- **ci:** Deploy Convex to prod on release + bake VITE_CONVEX_URL ([6ae8fd6](https://github.com/debuglebowski/SlayZone/commit/6ae8fd6))
- **ci:** Set JWT_PRIVATE_KEY and JWKS in Convex prod on deploy ([4eb2061](https://github.com/debuglebowski/SlayZone/commit/4eb2061))
- **ci:** Remove jwt/jwks from release workflow (one-time setup, not per-deploy) ([d5beac3](https://github.com/debuglebowski/SlayZone/commit/d5beac3))

### ✅ Tests

- **browser:** Add devtools e2e tests ([b1b35af](https://github.com/debuglebowski/SlayZone/commit/b1b35af))

### ❤️ Contributors

- Debuglebowski




## v0.1.55...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.55...main)




## v0.1.54...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.54...main)

### 🩹 Fixes

- **lockfile:** Sync app importer deps ([f7ba93a](https://github.com/debuglebowski/SlayZone/commit/f7ba93a))

### ❤️ Contributors

- Debuglebowski




## v0.1.52...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.52...main)

### 🩹 Fixes

- **app:** Add missing radix collapsible dependency ([98a7abf](https://github.com/debuglebowski/SlayZone/commit/98a7abf))

### 📖 Documentation

- Improve get started macOS instructions ([840bcb7](https://github.com/debuglebowski/SlayZone/commit/840bcb7))

### ❤️ Contributors

- Debuglebowski




## v0.1.51...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.51...main)

### 🚀 Enhancements

- **web-panel:** Add copy URL button ([5651bc7](https://github.com/debuglebowski/SlayZone/commit/5651bc7))
- **terminal:** Crash recovery, PATH enrichment, doctor validation ([5baa678](https://github.com/debuglebowski/SlayZone/commit/5baa678))
- **terminal:** Cmd+W closes focused pane, focuses adjacent pane/group ([5a9ea80](https://github.com/debuglebowski/SlayZone/commit/5a9ea80))
- **webview:** Block external app protocol launches ([aa08810](https://github.com/debuglebowski/SlayZone/commit/aa08810))
- **terminal:** Cmd+W closes task tab when sub-panel has nothing to close ([1d8a1a6](https://github.com/debuglebowski/SlayZone/commit/1d8a1a6))
- Update keyboard shortcuts modal ([e591aaa](https://github.com/debuglebowski/SlayZone/commit/e591aaa))

### 🩹 Fixes

- **terminal:** Fish PATH, unsupported shell doctor feedback, remove shell setting ([79a8da3](https://github.com/debuglebowski/SlayZone/commit/79a8da3))
- **kanban:** Ring only on keyboard focus, not hover ([600ebb4](https://github.com/debuglebowski/SlayZone/commit/600ebb4))
- **webview:** Remove preload-based window.open patching, rely on protocol handler ([4543ef2](https://github.com/debuglebowski/SlayZone/commit/4543ef2))

### ❤️ Contributors

- Debuglebowski




## v0.1.50...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.50...main)

### 🩹 Fixes

- Push specific tag instead of all tags on release ([f2bc8db](https://github.com/debuglebowski/SlayZone/commit/f2bc8db))
- Surface update errors to UI, show download progress ([262706a](https://github.com/debuglebowski/SlayZone/commit/262706a))

### ❤️ Contributors

- Debuglebowski




## v0.1.49...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.49...main)

### 📖 Documentation

- Second test change ([19edc26](https://github.com/debuglebowski/SlayZone/commit/19edc26))

### ❤️ Contributors

- Debuglebowski




## v0.1.48...main

[compare changes](https://github.com/debuglebowski/SlayZone/compare/v0.1.48...main)

### 🩹 Fixes

- Release script guards + clean changelog generation ([626930e](https://github.com/debuglebowski/SlayZone/commit/626930e))

### 📖 Documentation

- Add trailing newline ([0038a3a](https://github.com/debuglebowski/SlayZone/commit/0038a3a))

### ❤️ Contributors

- Debuglebowski




## v0.1.47...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.47...main)

### 🚀 Enhancements

- **tasks:** Signal bar priority indicators on kanban cards ([f33bc8c](https://github.com/debuglebowski/omgslayzone/commit/f33bc8c))
- **ui:** Add scroll + thin scrollbar to keyboard shortcuts dialog ([4c64a90](https://github.com/debuglebowski/omgslayzone/commit/4c64a90))
- **task:** Replace in-progress modal with header button ([ce37d16](https://github.com/debuglebowski/omgslayzone/commit/ce37d16))
- **updater:** Show in-app toast when update downloaded ([4b25110](https://github.com/debuglebowski/omgslayzone/commit/4b25110))
- **file-editor:** Render image files in editor panel ([c9d7fcb](https://github.com/debuglebowski/omgslayzone/commit/c9d7fcb))
- **file-editor:** Drag-and-drop files/folders from Finder into editor ([7d9cdac](https://github.com/debuglebowski/omgslayzone/commit/7d9cdac))
- **terminal:** Split terminals into groups with drag-and-drop ([dd53716](https://github.com/debuglebowski/omgslayzone/commit/dd53716))
- **file-editor:** Drag-and-drop to move files/folders within tree ([e0a8279](https://github.com/debuglebowski/omgslayzone/commit/e0a8279))
- **browser:** Multi-device responsive preview + web panel emulation ([4e8068d](https://github.com/debuglebowski/omgslayzone/commit/4e8068d))

### 🩹 Fixes

- **task:** Align title padding and font with kanban header ([ce6fa15](https://github.com/debuglebowski/omgslayzone/commit/ce6fa15))
- **ui:** Add left padding in zen mode to match right/bottom ([08c3fc9](https://github.com/debuglebowski/omgslayzone/commit/08c3fc9))

### 📖 Documentation

- Add known bugs section and star history to README ([750003a](https://github.com/debuglebowski/omgslayzone/commit/750003a))
- Update known bugs list ([656dc14](https://github.com/debuglebowski/omgslayzone/commit/656dc14))
- Trim known bugs list ([59052ae](https://github.com/debuglebowski/omgslayzone/commit/59052ae))

### 🏡 Chore

- Add star history image to assets ([b66bf1e](https://github.com/debuglebowski/omgslayzone/commit/b66bf1e))

### ❤️ Contributors

- Debuglebowski <>

## v0.1.46...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.46...main)

### 🩹 Fixes

- **file-editor:** Show gitignored files grayed out instead of hiding them ([62929e2](https://github.com/debuglebowski/omgslayzone/commit/62929e2))
- **ci:** Inject PostHog secrets into release build ([ed4dfc2](https://github.com/debuglebowski/omgslayzone/commit/ed4dfc2))

### 📖 Documentation

- **website:** Sync features with README, add status tracking ([a3b4a90](https://github.com/debuglebowski/omgslayzone/commit/a3b4a90))

### ❤️ Contributors

- Debuglebowski <>

## v0.1.45...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.45...main)

### 🩹 Fixes

- **terminal:** Catch EBADF on PTY resize when fd is invalid ([9ee1d2f](https://github.com/debuglebowski/omgslayzone/commit/9ee1d2f))

### ❤️ Contributors

- Debuglebowski <>

## v0.1.44...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.44...main)

### 🩹 Fixes

- Auto-updater restart — download before quitAndInstall, add dock progress ([9d0897f](https://github.com/debuglebowski/omgslayzone/commit/9d0897f))

### 💅 Refactors

- Remove checkAvailability + shell-path dependency ([56226fa](https://github.com/debuglebowski/omgslayzone/commit/56226fa))

### ❤️ Contributors

- Debuglebowski <>

## v0.1.43...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.43...main)

### 🩹 Fixes

- CLI detection in prod — use full path + enrich PATH with common bin dirs ([b7440ab](https://github.com/debuglebowski/omgslayzone/commit/b7440ab))

### ❤️ Contributors

- Debuglebowski <>

## v0.1.42...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.42...main)

### 🚀 Enhancements

- Add explode mode — grid view of all open task terminals ([7126a78](https://github.com/debuglebowski/omgslayzone/commit/7126a78))

### 🩹 Fixes

- Move shellPath() into checkAvailability to fix CLI detection without blocking startup ([77da6c5](https://github.com/debuglebowski/omgslayzone/commit/77da6c5))

### ❤️ Contributors

- Debuglebowski <>

## v0.1.40...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.40...main)

### 🩹 Fixes

- Await shellPath() to fix CLI detection in production ([ca522d6](https://github.com/debuglebowski/omgslayzone/commit/ca522d6))
- Auto-updater CJS/ESM interop — use default import ([d5774c7](https://github.com/debuglebowski/omgslayzone/commit/d5774c7))

### 🏡 Chore

- Replace tsc with tsgo for typechecking (22s → 5s) ([fd98337](https://github.com/debuglebowski/omgslayzone/commit/fd98337))

### ❤️ Contributors

- Debuglebowski <>

## v0.1.39...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.39...main)

### 🩹 Fixes

- Change Monosketch shortcut from Cmd+K to Cmd+U ([159cf09](https://github.com/debuglebowski/omgslayzone/commit/159cf09))

### ❤️ Contributors

- Debuglebowski <>

## v0.1.38...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.38...main)

### 🩹 Fixes

- Update Monosketch panel URL to app.monosketch.io ([5a37d14](https://github.com/debuglebowski/omgslayzone/commit/5a37d14))

### ❤️ Contributors

- Debuglebowski <>

## v0.1.37...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.37...main)

### 🩹 Fixes

- **tasks:** Add missing react-hotkeys-hook dependency ([903bccf](https://github.com/debuglebowski/omgslayzone/commit/903bccf))

### ❤️ Contributors

- Debuglebowski <>

## ...main

## v0.1.35...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.35...main)

### 🚀 Enhancements

- Add "Check for Updates" to app menu ([bfa6670](https://github.com/debuglebowski/omgslayzone/commit/bfa6670))

### 🩹 Fixes

- Disable auto-download on startup ([50c9bf2](https://github.com/debuglebowski/omgslayzone/commit/50c9bf2))

### ❤️ Contributors

- Debuglebowski <>

## v0.1.34...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.34...main)

### 🩹 Fixes

- Add favicon to website ([886b767](https://github.com/debuglebowski/omgslayzone/commit/886b767))
- Allow Cmd+R reload in production ([5404504](https://github.com/debuglebowski/omgslayzone/commit/5404504))
- Restore user PATH in production, simplify Claude CLI check ([d9f8443](https://github.com/debuglebowski/omgslayzone/commit/d9f8443))

### 📖 Documentation

- MacOS Gatekeeper note in README ([6040e4a](https://github.com/debuglebowski/omgslayzone/commit/6040e4a))

### ❤️ Contributors

- Debuglebowski <>

## v0.1.31...main

[compare changes](https://github.com/debuglebowski/omgslayzone/compare/v0.1.31...main)

### 🩹 Fixes

- GitHub links on website → SlayZone/SlayZone ([2799cfd](https://github.com/debuglebowski/omgslayzone/commit/2799cfd))

### ❤️ Contributors

- Debuglebowski <>
