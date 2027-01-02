/** Common controls exposed by native, HLS and embedded media players. */
export interface PlayerHandle {
  seekTo(seconds: number): void;
  getCurrentTime(): number;
  props: { playing: boolean };
}
