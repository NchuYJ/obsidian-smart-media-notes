import { TranscriptBlock } from "../../src/view/TranscriptBlock";
import { parseTranscriptBlock } from "../../src/subtitles/transcriptBlock";
import { TranscriptPlayback } from "../../src/subtitles/playback";
import { TranscriptLayoutModal } from "../../src/view/TranscriptLayoutModal";
import { paint, available } from "vocablab-reading-contract";

// User-provided excerpt; timestamps are demo values for component interaction checks.
let source = `source: "Videos/KFC Breakfast.mp4"
title: "A week of KFC breakfast"

[00:01.250 --> 00:07.250] would you believe me if I told you all these breakfast you see me eating here I actually bought from KFC
[00:08.500 --> 00:14.500] hey join me in today's video where I'm eating my way through China's KFC breakfast menu for an entire week
[00:15.750 --> 00:23.000] including a congee battle for the ages as I put the world's biggest fast food chains head to head in a blind taste test
[00:24.000 --> 00:28.500] to determine who does it's congee and you tiao best.`;

const host = document.querySelector<HTMLElement>("#transcript")!;
const playback = new TranscriptPlayback();
let session = playback.begin(['Videos/KFC Breakfast.mp4'], 0);
let card: TranscriptBlock | undefined;
let time = 0;
let playing: ReturnType<typeof setInterval> | undefined;
let annotated = false;
function setTime(seconds: number) {
  time = seconds;
  document.querySelector('#demo-position')!.textContent = `${seconds.toFixed(2)}s (simulated)`;
  playback.update(session, seconds);
}
function annotate() {
  if (!available) return;
  const contract = { plugin: { settings: { attachmentsFolder: 'Attachments' } }, tables() {}, patterns: [/(breakfast)/g], entries: () => [{}] };
  paint.call(contract, host, 'Notes/lesson.md');
  document.querySelector('#vocab-status')!.textContent = `Actual VocabLab annotator: ${host.querySelectorAll('.vl-term').length} matches`;
}
function render() {
  card?.unload();
  host.replaceChildren();
  card = new TranscriptBlock(host, parseTranscriptBlock(source)!, async (target) => {
    host.dataset.lastSource = target.source;
    host.dataset.lastTime = String(target.time);
    setTime(target.time);
  }, { playback, edit: () => new TranscriptLayoutModal({} as any, source, async (updated) => { source = updated; render(); }).open() });
  card.onload();
  document.querySelector('#block-source')!.textContent = '```smn-transcript\n' + source + '\n```';
  if (annotated) annotate();
}
render();

document.querySelector('#demo-next')!.addEventListener('click', () => {
  const next = parseTranscriptBlock(source)!.cues.find((cue) => cue.start > time);
  setTime(next?.start ?? 0);
});
document.querySelector('#demo-gap')!.addEventListener('click', () => setTime(7.5));
document.querySelector('#demo-other')!.addEventListener('click', () => { session = playback.begin(['Videos/Other.mp4'], time); });
document.querySelector('#demo-reset')!.addEventListener('click', () => { session = playback.begin(['Videos/KFC Breakfast.mp4'], 0); setTime(0); });
document.querySelector('#demo-vocab')!.addEventListener('click', () => { annotated = true; annotate(); });
document.querySelector('#demo-play')!.addEventListener('click', () => {
  const button = document.querySelector('#demo-play')!;
  if (playing) { clearInterval(playing); playing = undefined; button.textContent = 'Simulate playback'; }
  else { playing = setInterval(() => setTime(time >= 30 ? 0 : time + 0.25), 250); button.textContent = 'Pause simulation'; }
});
document.querySelector("#block-source")!.textContent = "```smn-transcript\n" + source + "\n```";
document.querySelector("#theme")!.addEventListener("click", () => {
  const dark = document.body.classList.toggle("theme-dark");
  document.querySelector("#theme")!.textContent = dark ? "Light mode" : "Dark mode";
});
