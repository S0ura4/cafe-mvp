/** Minimal ESC/POS encoder for 58/80 mm thermal printers. */
const ESC = 0x1b, GS = 0x1d;

export function encode(title: string, body: string, opts: { cut?: boolean; copies?: number } = {}): Buffer {
  const ascii = (s: string) => Buffer.from(s.replace(/[^\x20-\x7e\n]/g, (c) => (c === "×" ? "x" : c === "·" ? "-" : c === "−" ? "-" : "?")), "latin1");
  const one = Buffer.concat([
    Buffer.from([ESC, 0x40]),                       // initialise
    Buffer.from([ESC, 0x61, 0x01]), Buffer.from([ESC, 0x45, 0x01]), ascii(title + "\n"), Buffer.from([ESC, 0x45, 0x00]),   // centred bold title
    Buffer.from([ESC, 0x61, 0x00]), ascii(body + "\n"),
    Buffer.from([ESC, 0x64, 0x04]),                 // feed 4 lines
    ...(opts.cut === false ? [] : [Buffer.from([GS, 0x56, 0x41, 0x00])]),   // partial cut
  ]);
  return Buffer.concat(Array.from({ length: opts.copies ?? 1 }, () => one));
}
