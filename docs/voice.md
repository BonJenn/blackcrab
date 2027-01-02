# Voice in Blackcrab

## Desktop conversations

1. Click the microphone beside Send. If voice input needs setup, choose a
   computer under **Settings → Voice → Send microphone audio to**. This choice
   controls where dictation goes, even when you are working on another computer.
   Choose **Off** to revoke it. Use the microphone test to check your input.
2. Return to the composer and click the mic. Allow microphone access and choose
   a transcription model if prompted. A missing model needs a download on the
   selected computer. Finish dictation to review the draft before sending.
3. Hover over a completed reply and click its speaker to hear it. To hear new
   replies automatically, open a conversation and click the speaker beside the
   microphone. Click the square to stop the current reading. Click the speaker
   again to turn off automatic reading.

Playback uses an installed local system voice. It skips fenced code and link
destinations and limits long readings to the first 12,000 characters. Dictation
stops speech so the microphone does not pick up the answer. Automatic reading
is scoped to the open thread. It ignores history and incomplete or failed runs.

For guidance on a specific Mac window, open **Blackcrab Live** from the menu
bar waveform. Its microphone and window sharing are separate from chat
dictation. See [Blackcrab Live](blackcrab-live.md) for setup, charges and how
to combine **Hands-free** with **Read aloud**.

## iPhone and iPad

These controls require a native build containing Blackcrab Speech. They are
off by default and reset when the app restarts.

1. Open **Settings → Voice**, choose where to transcribe, and enable
   **Background dictation**. Enable **Read replies aloud** if you want spoken
   answers. People nearby may hear them even with silent mode on.
2. Open a thread and start recording while Blackcrab is on screen. Wait for
   recording to start, then switch apps or lock the phone. Come back to finish
   or cancel. A recording can last up to five minutes.
3. For one hands-free turn, start with an empty composer in an idle, connected
   thread. Tap **Send after pause** during recording and confirm before leaving.
   Speak after you confirm. Three seconds of quiet after speech triggers
   transcription and sends the unchanged draft once. Nearby speech can be
   included. Tap **Cancel** on the send control to go back to ordinary
   dictation. Each new recording needs a fresh confirmation.

A recording alone does not authorize sending. A manual stop, interrupted
recording, edited draft, attachment, queued turn, approval prompt or expired
send window prevents the automatic send. Check the draft after returning.
The microphone does not start a new recording after the reply.

**Read replies aloud** follows the answer to the message you sent in the open
thread. Use **Cancel spoken reply** while waiting or **Stop reading** during
playback. Switching threads or starting a recording cancels reading. The app
requests a short window of background time after recording. If the phone
suspends the app or the reply takes too long, open the thread to read it.
Blackcrab never plays silence to keep itself awake.

## Device checks before release

- Use a fresh test account and a harmless thread. Verify permission denial,
  then authorize a microphone and transcription destination. Confirm voice
  input works with a real model and that changing the destination cancels it.
- On Mac, test manual and automatic reading, stop during a long reply, start
  dictation during speech, and switch to a second machine with a similar thread.
  Check Live separately with a disposable window.
- On an iPhone, compare leaving the app with background recording off and on.
  Test switching apps, locking, cancelling, a call, unplugging headphones,
  connection loss and the five-minute limit. Confirm that only a deliberately
  armed turn can send, exactly once. Check both quick and slow replies and
  verify microphone and audio-session cleanup.
