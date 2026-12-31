# Blackcrab Live preview

Live is an optional native panel in the Mac launcher. It needs macOS 14 or later
and a build containing Live. The managed workspace and its provider threads keep
their existing owners. The iOS viewer needs a new native iOS build.

## Start on Mac

1. Choose **Open Blackcrab Live** from the waveform in the menu bar. With the
   launcher focused you can also press **⌘⇧L**.
2. Click **Find windows**. Allow screen recording if macOS asks, relaunch if
   prompted, and choose one ordinary application window. Use a disposable
   window with no private information. Content can change during capture.
3. Leave the key empty for a local or paired view-only preview. To enable
   directions, enter an OpenAI API key with access to GPT-5.4 mini. API charges
   are separate from your ChatGPT plan. Click **Start Live**.
4. Try “Point to the search field.” Sending a direction shares one snapshot,
   your direction and the current sequence of approved actions with OpenAI.
   A new direction supersedes pending work. Every approved action requests a
   follow-up snapshot and model step. Live limits each session to 20 requests
   and 15 minutes. A request limit does not guarantee a particular dollar cost.
5. **Check Accessibility** on the setup screen before trying actions. Supported
   targets include labeled buttons, checkboxes, radio buttons, links and
   ordinary editable text fields with an insertion point. Review the actual
   target and text. **Allow once** expires after 30 seconds. No raw keyboard or
   global mouse events are sent. After a move, resize, overlapping same-app
   window or inaccessible control, reselect the window or act manually.
6. **Pause** cancels pending work and speech while preview continues. **Stop
   Live** in the panel or menu bar ends sharing. Escape works when the panel
   has focus. Stopping cannot undo an action already delivered or retract a
   request already submitted.

The preview marks the suggested location. A temporary pointer also appears if
the selected application is active. Use **Copy brief** to review and paste the
current goal, approved actions and last observation into a Claude or Codex
thread. This writes text to your system clipboard. Live never sends to a
provider thread on your behalf.

## Voice

The microphone button fills the draft with on-device Apple speech recognition.
Review and send the text. For automatic submission, select **Hands-free** and
confirm. After 1.8 seconds without a transcript change Live sends the direction.
New speech cancels a pending proposal. Nearby speech can trigger paid requests.
The phrases “pause live” and “stop live” work when recognized in hands-free
mode. Use the stop button for reliable cancellation. A voice command cannot
approve a proposed action. **Read aloud** uses the Mac speech synthesizer outside
hands-free mode. Recognition availability depends on local language support.

## Pair an iPhone or iPad

On the Mac choose **Pair iPhone or iPad**. In the iOS app open **Settings →
Connections → Blackcrab Live → Scan Mac code**. Allow camera and local network
access. Keep both devices on a network that permits Bonjour. The QR code carries
a one-time TLS key. Anyone who scans it first can view the window and, if a key
was entered, spend the session request budget and approve actions. Keep it
private. A code expires after 60 seconds. Only one connection is accepted.

Use the iOS keyboard or dictation for steering, review actions or stop from the
phone. A disconnected phone must scan a new code. This is a temporary direct
connection, independent of standard host pairing. It does not use the hosted
relay. The phone never receives the OpenAI key. See [privacy](../PRIVACY.md).

## Verification

Run the native protocol tests on a Mac with Xcode installed.

```sh
swiftc src-tauri/live/*.swift packages/live/ios/LiveWire.swift src-tauri/tests/LiveTests.swift -o /tmp/blackcrab-live-tests
/tmp/blackcrab-live-tests
```

The tests use synthetic frames and loopback TLS. For acceptance use a signed
build and isolated fixture window. Verify denied and granted permissions,
approved and declined input, control changes before approval, speech interruption,
phone backgrounding, lock, quit, and reconnection. Check on a physical phone
with a camera. The simulator cannot prove QR pairing. Model billing and accuracy
require separate provider testing. This feature uses the OpenAI Responses API
with image input and structured output. It has no dependency on private Skydive
interfaces or a particular ChatGPT desktop installation.
