# Upgrading an installed background service

Until 0.4.5 a launcher could only attach to the service runtime it was built
with. The runtime's manifest digest is compiled into the launcher and its
helper, and the installed configuration, helper binding and OS registration all
name it, so a launcher carrying a different runtime refused the installed
service ("Background service issuer is unavailable"). Every release from 0.4.0
to 0.4.4 therefore shipped the same Apple-silicon runtime, `c04c4d44…`.

0.4.5 changes the runtime (paired models, IDE saving, the Windows browser
channel), so the launcher now replaces an installed runtime itself.

## What happens

On start the launcher asks for the service status as before. If the installed
runtime is one an earlier release installed, the status is `upgradeRequired`
and the launcher performs `upgrade` without asking:

1. **Stop and unregister.** The existing Uninstall action, built from the
   installed configuration: it stops the service, waits for the OS and the
   helper's own record to confirm it stopped, and removes the launchd unit,
   systemd unit or scheduled task. Agents that are working are stopped.
2. **Copy the database.** `statev2.sqlite` with its `-wal` and `-shm`,
   `settings.json` and `keybindings.json` are copied to
   `host/upgrade-backups/<first 16 digits of the old manifest>/`. Nothing reads
   this copy back; it is there for a person to recover from.
3. **Replace the runtime.** The bundled runtime is staged, verified and
   version-checked beside the installed one. The installed version directory is
   then moved, whole, to `host/runtime/retired/<old manifest>/` and the new one
   takes its place. If the new one cannot be published the old one is put back.
4. **Rewrite the configuration and binding.** The configuration names the new
   manifest; its path, secret, environment id and browser capability are
   unchanged. This build's helper is installed and bound with the same
   generation and environment id.
5. **Register and start** through the ordinary Install action.

`host/userdata` is never moved or rewritten: conversations, settings,
credentials, pairings and the environment identity stay where they are.

## What is accepted

Only the manifests listed in `PREDECESSORS` in
`src-tauri/src/managed_service_issuer.rs`, per platform:

| Platform | Release | Manifest |
|---|---|---|
| Apple silicon | 0.4.0–0.4.4 | `c04c4d4498a552d3c1ca26c2d600ddde7ed513c8c6030d5f7ce79ece15f45e83` |
| Linux x64 | 0.4.4 | `491d73ac66be7a27338adace318d7dd41f3c107b5e4ec3be68b7e1de7a791775` |
| Windows x64 | 0.4.4 | `54e12d14ab2455530dbce83c3028940595eed637181514264059087610097648` |
| Apple silicon | 0.4.5 | `eda8408d56339d98d5e6905b417295add611f0afca1af73bb1da60cf5cbb2160` |
| Linux x64 | 0.4.5 | `3819159dd522d732303965ca5d81679d274e4a7393d8d248bd00388ec5e1baa9` |
| Windows x64 | 0.4.5 | `608b24056ac3f118a881b35e99a484925a5d962bb4bfd9cd1f30d26d76bae495` |
| Apple silicon | 0.4.6–0.4.9 | `abc8ff1e6868528a97c45bd2bf37507b90887026ddac6df2e72e2c3d3d034a67` |
| Linux x64 | 0.4.6 | `251c0544067d2f25ce17add23f06c85da4a1d22708e74d3c8873851e04bfa1f2` |
| Windows x64 | 0.4.6 | `a17422616ca56e8d0eebbd7f19f3b17964961ab8181b8800a5ebade0c5090ad2` |
| Linux x64 | 0.4.7 | `7e7bacfc80985979317bf2737456b893399644c125f0cfedd6805ec03ed681ec` |
| Windows x64 | 0.4.7 | `8c39bad3dac93e5e2f0f940c2dcd749fd312aff2620865b831d06c6957449df0` |
| Linux x64 | 0.4.8 | `7b4a5e168d8617ebc4ad05e2739c4d2ae9289430a73f4d660b2755e965abdd03` |
| Windows x64 | 0.4.8 | `1bb1989c2fdd76930bb388165d7291a01c28ede515fa5769b5bdf87f95c6b12e` |
| Linux x64 | 0.4.9 | `eea1df4077a0eb23ca45f324a2dd7c60ce22ac665c5fccbc357d31fce41711f1` |
| Windows x64 | 0.4.9 | `d22542049fde75d7f40ca09ea5731286cbeb6abbf163e2d712601e1efd2afe62` |
| Apple silicon | 0.4.10–0.4.11 | `7b64f483c5d159a20aa7f26fd8465fcf1d75d58b6159b46e2be4ecd365373e8d` |
| Linux x64 | 0.4.10 | `bbc70a27a400b2a1f486c029efed85ccdcb6b94107bc0b05f3efc722ee7775ef` |
| Windows x64 | 0.4.10 | `36cb4b8b6646c4ccdfa621ca17addcb249e39eefcb34f2a122fb4b9d343d20a4` |
| Linux x64 | 0.4.11 | `242e1c817990e48d76062609b86a7f3f569ed78672d184df2714185306369dff` |
| Windows x64 | 0.4.11 | `6838c09310abda2d420e7d51cd9ab261616d843f01e7400d69b7f48bc2835576` |

The Linux and Windows installer runs record the embedded manifests for
[0.4.7](https://github.com/BonJenn/blackcrab/actions/runs/44203043610), [0.4.8](https://github.com/BonJenn/blackcrab/actions/runs/44263610023), [0.4.9](https://github.com/BonJenn/blackcrab/actions/runs/44363422147), [0.4.10](https://github.com/BonJenn/blackcrab/actions/runs/45722666191), [0.4.11](https://github.com/BonJenn/blackcrab/actions/runs/53099378561).
The Apple silicon values come from the verified release payloads.
The installer upgrade checks now start from the published 0.4.11 packages.

Service builds are not byte-reproducible: the same source gives a different
manifest on every build. So every release has new digests, and the digests of
a release must be added here, from its own build records, before the next
release is built. A launcher that already carries the installed runtime's
digest as its own does nothing.

A predecessor is accepted only for stopping, unregistering and confirming
stopped. It is never attached to, started or issued credentials, and Start,
Restart and Install are refused while one is installed. A runtime that is
neither this build's nor a listed predecessor is refused exactly as before.
**Every release that changes the runtime must add the runtime it replaces to
this list**, or its users cannot upgrade.

## Interruption

Each step is skipped if an earlier attempt completed it, and the status stays
`upgradeRequired` until the configuration, binding and installed layout all
name the new runtime, so reopening Blackcrab finishes an interrupted upgrade.
The one window with no installed runtime is between the two renames in step 3;
the next attempt finds the retired directory and publishes without retiring
again.

## The service's search path (0.4.6)

On a Mac the launchd unit carries a fixed `PATH`, written when the service is
registered: the launcher's own search path plus a few standard folders. The
launcher's path comes from a login shell, which does not read `~/.zshrc`, so a
folder added only there is missing. 0.4.5's upgrade removes and re-creates the
unit, so it rebuilt that list and could drop folders an earlier registration
had; and `~/.local/bin`, where Claude's own installer puts `claude`, was never
on it. The owner hit this on the first Mac upgraded: "Claude Agent CLI was not
found on PATH".

From 0.4.6 the Mac unit always includes `~/.local/bin`, and removing a unit
saves its `PATH` to `service-search-path` in the owner directory, which the
next registration appends. A service already upgraded by 0.4.5 gets
`~/.local/bin` when 0.4.6 re-registers it; folders 0.4.5 dropped are not
recoverable. The service reads its search path once at start, so a tool
installed later in a folder not on the list needs a link in a listed folder
(`/opt/homebrew/bin`, `/usr/local/bin`) or a re-registration.

## Not supported

- Going back. A 0.4.4 launcher refuses a service upgraded by 0.4.5. To go back
  by hand: stop the service, move `retired/<old manifest>` back to
  `versions/0.1.7`, and restore `configuration.json`'s `manifestDigest` and the
  old binding. The database copy covers a runtime that changed the database;
  0.4.5's does not.
- Cleaning up. Retired runtimes (about 350 MB each) and database copies are
  never deleted.
- Direct (non-service) workspaces. They are not migrated.

## Evidence

Unit tests cover phase detection for every interruption point, the retire and
publish transaction, refusal of an active session or unknown runtime, and the
database copy. The Linux and Windows jobs first install and open the
published 0.4.11 package, then install the candidate over it. They check
that the service identity and data survive. When a runtime changes, the
jobs also check for a retired runtime and a database backup. On Apple
silicon, verify both fresh installation and upgrade with the signed Mac
package before publication.
