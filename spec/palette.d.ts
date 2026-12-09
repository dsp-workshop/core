/** Indices of the 25 standard swatches in the 256-color monitor palette. */
export declare const StandardPaletteColor: {
  readonly White: 2;
  readonly Red: 13;
  readonly RedOrange: 23;
  readonly Orange: 33;
  readonly Amber: 43;
  readonly Gold: 52;
  readonly Yellow: 63;
  readonly YellowGreen: 73;
  readonly Lime: 82;
  readonly Chartreuse: 91;
  readonly Green: 103;
  readonly SpringGreen: 113;
  readonly Mint: 123;
  readonly Cyan: 135;
  readonly CyanBlue: 145;
  readonly SkyBlue: 154;
  readonly Azure: 164;
  readonly RoyalBlue: 174;
  readonly Blue: 186;
  readonly Indigo: 196;
  readonly Violet: 206;
  readonly Purple: 216;
  readonly Magenta: 227;
  readonly HotPink: 237;
  readonly Rose: 247;
};

/** Union of the 25 standard palette color indices. */
export type StandardPaletteColor = (typeof StandardPaletteColor)[keyof typeof StandardPaletteColor];
