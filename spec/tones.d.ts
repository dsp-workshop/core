/** Catalog of all 24 native traffic monitor speaker tone identifiers. */
export declare const ToneId: {
  readonly Piano1: 1;
  readonly Piano2: 2;
  readonly Bass1: 3;
  readonly Bass2: 4;
  readonly Organ1: 5;
  readonly Organ2: 6;
  readonly Pad1: 7;
  readonly Pad2: 8;
  readonly Pad3: 9;
  readonly Brass: 10;
  readonly DreamBell: 11;
  readonly Glass: 12;
  readonly Guitar: 13;
  readonly MusicBox: 14;
  readonly Keyboard: 15;
  readonly Trumpet: 16;
  readonly Violin: 17;
  readonly SubBass: 18;
  readonly Drumpad: 19;
  readonly Alarm1: 20;
  readonly Alarm2: 21;
  readonly Alarm3: 22;
  readonly Alarm4: 23;
  readonly Alarm5: 24;
};

/** Union of all valid traffic monitor tone identifiers. */
export type ToneId = (typeof ToneId)[keyof typeof ToneId];
