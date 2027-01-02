Continue in /private/tmp/bc-voice-jan01 on feature/blackcrab-voice
(implementation c1c9d69, parent feature/active-subagents 51e725b).
Read the latest checkpoint in docs/agent-handoff.md. Check both PRs and
integrate the parent first. Verify stage again before merging voice.
Desktop 0.4.11 and iOS 1.1.1 (10) were already delivered separately.
No local build is running. See docs/voice.md for the physical acceptance
checks. The finish line for delivery includes the verified normal Mac install
and TestFlight availability. Do not publish a new release or change the
existing manual App Store submission as part of feature development.

Earlier checkpoints follow.

Continue desktop 0.4.11 in /private/tmp/blackcrab-0411-service on
fix/macos-service-stop-0411 (implementation 85c57d3). Read the top checkpoint
in docs/agent-handoff.md first. PRs #377 through #382 merged. Draft 506078302
opens but cannot restart or uninstall the service on macOS 15. Keep it private.
Check portable workflow 53082822858 and handles 62477 and 82711. Integrate
the service correction through stage and main and verify identical trees.
Build a fresh draft, test the exact signed app on disposable Macs, verify the
installers, then publish, verify, install safely and finish the site release.
Keep iOS 1.1.1 (9) unchanged and preserve live sessions. Earlier checkpoints follow.

---

Continue the desktop 0.4.11 startup correction in /private/tmp/blackcrab-0411-runtime
on fix/macos-live-runtime-0411 (implementation 7a699f3). Read the top checkpoint
of docs/agent-handoff.md first. PRs #377 through #380 merged. The initial Mac
draft failed to launch because dyld could not find the Swift concurrency
runtime. It is archived privately and must never be published. No builds
are running. Integrate the fix into stage and main, build a new 0.4.11 draft
and prove signed Mac startup, service lifecycle, upgrade and installer integrity
before publication, installation and website deployment. Preserve active
sessions and the existing iOS 1.1.1 (9) distribution. Earlier checkpoints follow.

---

Continue the production desktop 0.4.11 release in /private/tmp/blackcrab-prod-050
on the existing release/0.5.0 branch. The owner selected tag v0.4.11.
Read the production checkpoint in docs/agent-handoff.md.
The owner clarified that an iOS build is optional. Keep iOS at 1.1.1 and
leave build 9 and the existing App Review submission untouched. No iOS upload
is planned. #377 merged to stage as 8cdc01b8. Validate and merge #378, then
retarget #379 to stage, validate and integrate it before promoting to main.
No local build is running. Complete isolated native acceptance, signed release
verification and normal Mac installation. Preserve active user data and
sessions. Earlier checkpoints follow.

Continue agent crabs in /private/tmp/blackcrab-crabs-377 on feature/agent-crabs,
implementation cb8375a plus this docs checkpoint. Read the top checkpoint in
docs/agent-handoff.md and docs/mission-control.md. Check the feature PR and
its Mission Control parent #377. Validate and merge the parent to stage before
integrating the child. Verify both current bases, reviews, checks and diffs.
No local build running. The temporary Apple silicon workspace under
/private/tmp/bc375-build/crab-icons passed packaging and signature checks.
It needs its launcher. Device checks, full acceptance, normal Mac installation
and iOS TestFlight delivery are pending. Preserve the main checkout and
existing sessions. Earlier checkpoints follow.

Continue the Mission Control stage PR in /private/tmp/blackcrab-mission-375
on feature/mission-control, implementation 896490a with a docs-only follow-up.
Read the 2026-12-31 checkpoint and docs/mission-control.md. Check the PR,
base, reviews and CI before merging. No local build running. The validated
Apple silicon workspace in /private/tmp/bc375-build/mission-control needs
its outer launcher. It has not been installed or released. Mobile tests passed
with one skip. Native acceptance, current Mac installation and processed iOS
TestFlight availability remain separate. Prior checkpoints follow.

Continue Blackcrab Live in /private/tmp/blackcrab-live-mac on feature/blackcrab-live.
Read the 2026-12-23 checkpoint in docs/agent-handoff.md and docs/blackcrab-live.md.
Implementation 0d656c7, then docs only. Check the stage PR, reviews and CI.
No build is running. Standalone Mac preview opens, iOS simulator build succeeded,
device panel did not expose iOS. Preserve primary checkout and sessions.
Physical pairing, control, speech and provider testing, integrated Mac installation
and TestFlight delivery still need verification. Earlier context follows.

Mobile iPad IDE mode, widget and pane mode ship as version 1.1.0 (build 8), submitted for App Review
on 2026-11-21 and waiting; see the "Mobile iPad features checkpoint" at the top of docs/agent-handoff.md.
Pane mode and IDE mode were seen on an iPad simulator; the widget never has been.

Continue the authorized Blackcrab parity task and0.4.4 release for Mac, Windows
and Linux. Read AGENTS.md and the CURRENT docs/agent-handoff.md checkpoint first.
Keep paired AGENTS.md/CLAUDE.md identical; preserve dirty main checkout and user data.
Do not stop at a merge: finish launcher/service/installer delivery. For required CI
waits, watch the PR and END; on wake inspect and act. Do not poll CI. Publish tested
stage-to-main with verified installers. Publication is already authorized.

P=/Volumes/G-DRIVE PRO/Programming/.blackcrab-parity-probes.
PR306 merged/unwatched at4ac132512eb65f39d46cfd88b6dfdba96db52c74, final head
0e53afc5145d699df6525352215265f7f96f2d28, all11 checks passed, no reviews/comments.
Actual host/helper/systemd/native attachment test:1 passed,0 failed,0 ignored in
job132390531684/run43576064552; captured producer groups settled, zero prompts.
Active P/linux-workspace-delivery-044, branch feat/linux-workspace-delivery, same
base as above. Read adjacent linux-workspace-delivery-044-plan.json for current
PR/head/watch, and docs/linux-installed-workspace.md for exact acceptance boundaries.
PR307: https://github.com/BonJenn/blackcrab/pull/307. Its native Linux job PASSED on
188b2162bf9c26a1f7ea3ca0a115cd62c21d5f50 (run43647348987, all13 checks): real deb and
AppImage, workspace window open and attached, window close ends Root, service
survives, identity retained, cleanup passed, screenshots inspected. Three
Linux-only product fixes landed (umask002 application data, short profile at
~/.blackcrab/desktop for Chromium's108-byte socket limit,60s first lifecycle
reply). Open: Ctrl+Q did not quit (window close did), startup errors are
invisible because Root discards workspace stderr, title reads "Blackcrab (Beta)".
The CURRENT checkpoint in docs/agent-handoff.md supersedes the paragraph below.
The owner asked on2026-11-14 to be consulted before any tag or publication.

The extended Linux workflow now builds both real payloads and normal Debian and
AppImage candidates on Ubuntu22.04, verifies actual package bytes/inventories and
runs installed GUI startup/quit/service-survival/reopen in a new OS account using
Xvfb/Openbox/official Tauri WebDriver. No native invoke or success stubs. Native
CI is pending; require both sessions and cleanup, then inspect screenshots before
claiming acceptance. Local3 controller tests,18 startup/renderer tests and root
TypeScript pass. No local build/app/service is running. Current source version is
still0.4.3; private candidates are unsigned for updates and unpublished. Finish
handoff push/link, then watch307 and END; fix or merge on wake.

Next: Linux compatibility and signed release/update path, Windows private IPC/ACL/
service/installed launcher, coherent0.4.4 bump, tested stage-to-main, signed installer
verification and all three public downloads. Mac0.4.3/Windows/Linux0.3.0 remain live.
Preserve c04c4d4498a552d3c1ca26c2d600ddde7ed513c8c6030d5f7ce79ece15f45e83 Mac host,
helper/configuration/data and unchanged producer freeze. PR297/301 fixes remain
required; do not duplicate. PR300 IDE stays inactive. PR304 is independently owned
DRAFT0.4.5 second-model recipes, head0b838c49f20e5b15c86fd622aed931aa62f89369;
do not merge/activate/duplicate it. Do not run installer QA on the user's Mac.

Mobile is delivered: Blackcrab Remote1.0.0(5), Apple app6780360079,
bundle dev.blackcrab.remote, correct Jonathan Benn teamYF28W3NGG6. Apple build
8e31043e-b547-4264-9c27-d312772e7bdc is VALID/IN_BETA_TESTING in the existing owner
group; P/mobile-testflight-polish-xn2t7paa/testflight-delivery-verification.json.
No upload/build active and no OTA published. Do not repeat it. Device login/haptics/
data acceptance remains separate. Clerk Native API/iOS setup and Apple/GitHub sign-in
configured; Google is explicitly owner-deferred. No repeat approval request. Existing
credentials are authorized; keep private values out of Git/logs/chat. Preserve account
identities and spending limits. Full off-LAN two-computer+iOS control/revocation/push,
hosted beta entitlements, and final full parity still need evidence.

The user requested an independent NEW website redesign session:
<t3-thread://v2/95c98c5c-276e-4ac8-b422-c5d8447bafe7/mcp:launch:52c478392d53de435662458de3e6d1957fa5cc9fe7cdab0af947fe25ae477d77>.
Read P/website-redesign-session.json. Project root is
/Volumes/G-DRIVE PRO/Programming/blackcrab-landing; separate worktree is
/Users/jonathanbenn/.t3/worktrees/blackcrab-landing/design-blackcrab-product-site.
The redesign is implemented in blackcrab-landing PR18, head 9e03f93, but the
session has finished with publication BLOCKED: Vercel paused the Hobby team for
exceeding its Fast Origin Transfer quota. It verified the existing public site is
paused too, until December 13 absent account resolution. No paid upgrade, merge or
deployment was made. The Cloudflare/PlanetScale spending approval does not cover
Vercel Pro. Do not duplicate or overwrite the design work; read that thread before
acting. Original app work remains active. Coordinate actual release-version changes
when website publication can resume.

Finish with real delivered builds, full parity and current handoffs, not just green
PRs. Full two-computer+iOS off-LAN control/revocation/push and hosted beta entitlements
remain separate from the completed source/import/account setup. Refresh this prompt
and the handoff as delivery/active-handle status changes.
