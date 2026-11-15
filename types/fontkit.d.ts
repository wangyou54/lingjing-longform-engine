/** fontkit 3.x 未随包发布类型声明，这里按本项目用到的面声明为 any */
declare module 'fontkit' {
  export interface FontKitGlyph {
    id: number;
    path?: { commands?: { command: string; args: number[] }[] };
  }
  export interface FontKitFont {
    type?: string;
    postscriptName?: string;
    numGlyphs?: number;
    characterSet?: Set<number>;
    cmap?: { tables?: { platformID?: number; encodingID?: number; table?: unknown }[] };
    glyphForCodePoint(cp: number): FontKitGlyph | null | undefined;
    getGlyph(id: number): FontKitGlyph | null | undefined;
    glyphsForString(str: string): FontKitGlyph[];
  }
  export function create(buffer: Buffer | ArrayBuffer | Uint8Array): FontKitFont;
  export function openSync(path: string): FontKitFont;
}
