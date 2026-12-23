import assert from "node:assert/strict";
import { sniffAudio, sniffVideo } from "../static/pictures.mjs";
const enc = s => new TextEncoder().encode(s);
const join = (...parts) => { const b = new Uint8Array(parts.reduce((n,p)=>n+p.length,0)); let i=0; for (const p of parts) { b.set(p,i); i+=p.length; } return b; };
const box = (type, ...parts) => { const body = join(...parts), b = new Uint8Array(8+body.length); new DataView(b.buffer).setUint32(0,b.length); b.set(enc(type),4); b.set(body,8); return b; };
const ftyp = (brand, compatible="") => box("ftyp",enc(brand),new Uint8Array(4),enc(compatible));
const track = kind => box("trak",box("tkhd",new Uint8Array(84)),box("mdia",box("mdhd",new Uint8Array(24)),box("hdlr",new Uint8Array(8),enc(kind),new Uint8Array(13))));
const moov = (...kinds) => box("moov",box("mvhd",new Uint8Array(100)),...kinds.map(track));
const mdat = box("mdat",new Uint8Array(64)), film = moov("vide","soun");
const large = join(Uint8Array.of(0,0,0,1),enc("mdat"),Uint8Array.of(0,0,0,0,0,0,0,24),new Uint8Array(8)); // 64-bit size
const rest = join(new Uint8Array(4),enc("mdat"),new Uint8Array(40)); // size 0: to the end
for(const brand of ["isom","iso2","iso6","mp41","mp42","avc1","av01","dash","MSNV","3gp5","M4V ","zzzz"]) assert.equal(sniffVideo(join(ftyp(brand),film,mdat)),"video/mp4",brand);
// An Android phone's AV1 clip (owner report, December 23, 2026): fragmented, none of the older brands.
assert.equal(sniffVideo(join(ftyp("iso6","iso6av01dsmsmsixdash"),box("free",new Uint8Array(48)),film,box("moof"),mdat)),"video/mp4");
for(const media of [mdat,large,join(large,box("free"))]) assert.equal(sniffVideo(join(ftyp("isom"),media,film)),"video/mp4","index after the media");
assert.equal(sniffVideo(join(ftyp("qt  "),box("wide"),mdat,film)),"video/quicktime");
assert.equal(sniffVideo(join(ftyp("mp42","isomqt  "),film)),"video/quicktime");
assert.equal(sniffVideo(join(ftyp("isom"),moov("soun"))),"video/mp4","sound alone still plays");
for(const [what,b] of Object.entries({"M4A audio":join(ftyp("M4A ","mp42isom"),moov("soun"),mdat),"M4B audio":join(ftyp("M4B "),moov("soun")),
  "HEIC picture":join(ftyp("heic","mif1heic"),box("meta",new Uint8Array(40)),mdat),"AVIF picture":join(ftyp("avif","mif1miafMA1B"),box("meta",new Uint8Array(40)),mdat),
  "AVIF sequence":join(ftyp("avis","avifmsf1"),moov("pict"),mdat),"AVIF sequence with sound":join(ftyp("avis","avifmsf1"),moov("pict","soun"),mdat),"no index":ftyp("isom"),"index hidden by the rest":join(ftyp("isom"),rest,film),
  "word in the media":join(ftyp("isom"),box("mdat",film)),"subtitles only":join(ftyp("isom"),moov("text")),
  "cut index":join(ftyp("isom"),film).subarray(0,120),"box larger than the file":join(ftyp("isom"),Uint8Array.of(0,0,255,255),enc("free"),film),
  "box smaller than its header":join(ftyp("isom"),Uint8Array.of(0,0,0,4),enc("free"),film)})) assert.equal(sniffVideo(b),"",what);
assert.equal(sniffVideo(Uint8Array.of(0x1a,0x45,0xdf,0xa3)),"video/webm");
assert.equal(sniffVideo(enc("OggS")),"video/ogg");
for(const b of [new Uint8Array(),enc("<html>.mp4</html>"),enc("ftypisom"),ftyp("isom").subarray(0,15),Uint8Array.of(0x1a,0x45,0xdf)]) assert.equal(sniffVideo(b),"");
const huge = join(ftyp("isom"," ".repeat(4096)),film);assert.equal(sniffVideo(huge),"");
const offset = join(new Uint8Array(7),ftyp("isom"),film);assert.equal(sniffVideo(offset.subarray(7)),"video/mp4");
const tiny = join(ftyp("isom"),new Uint8Array(16*1024*1024-32).map((_,i)=>i%8<3?0:i%8===3?8:97));const began = performance.now();assert.equal(sniffVideo(tiny),"");assert(performance.now()-began<1000,"smallest boxes, largest inline file");
// Millions of the very boxes it looks for, at each level: visited, none kept.
const pack = (type,room) => { const b = new Uint8Array(room); for (let i=0;i<room;i+=8) { b[i+3] = 8; b.set(enc(type),i+4); } return b; };
for (const [level,wrap] of [["moov",x=>x],["trak",x=>box("moov",x)],["mdia",x=>box("moov",box("trak",x))],["hdlr",x=>box("moov",box("trak",box("mdia",x)))]]) {
  const hostile = join(ftyp("isom"),wrap(pack(level,16*1024*1024-64))), before = process.memoryUsage().heapUsed, from = performance.now();
  assert.equal(sniffVideo(hostile),"",level);
  assert(performance.now()-from < 1000 && process.memoryUsage().heapUsed-before < 32*1024*1024,level+" boxes stay cheap");
}
assert.equal(sniffAudio(enc("RIFF\0\0\0\0WAVEfmt ")),"audio/wav");
assert.equal(sniffAudio(enc("ID3\x04")),"audio/mpeg");
assert.equal(sniffAudio(Uint8Array.of(0xff,0xfb,0x90,0x64)),"audio/mpeg");
for(const b of [Uint8Array.of(0xff,0xea),Uint8Array.of(0xff,0xfb,0xfc,0),Uint8Array.of(0xff,0xeb,0x90,0),Uint8Array.of(0xff,0xfb,0x9c,0),Uint8Array.of(0xff,0xf9,0x90,0),enc("RIFF\0\0\0\0AVI ")]) assert.equal(sniffAudio(b),"");
console.log("audio classifier PASS: WAV, tagged and untagged MP3, reserved/short headers");
console.log("video container classifier PASS: tracks decide, any brand, fragmented, index last, pictures and M4A refused, truncated/spoof, byte offsets");
