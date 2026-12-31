import path from 'node:path';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const TYPES = [
  { ext: '.pdf', mime: 'application/pdf', magic: Buffer.from('%PDF-') },
  { ext: '.docx', mime: DOCX, magic: Buffer.from([0x50, 0x4b, 0x03, 0x04]) },
  { ext: '.doc', mime: 'application/msword', magic: Buffer.from([0xd0, 0xcf, 0x11, 0xe0]) },
];

/** The file's type when both its extension and its first bytes say PDF or Word; else null. The browser's claim is ignored. */
export function resumeType(name: string, body: Buffer): { ext: string; mime: string } | null {
  const ext = path.extname(name).toLowerCase();
  const type = TYPES.find((t) => t.ext === ext);
  return type && body.subarray(0, type.magic.length).equals(type.magic) ? { ext: type.ext, mime: type.mime } : null;
}
