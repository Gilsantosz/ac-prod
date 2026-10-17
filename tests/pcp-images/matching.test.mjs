import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageFileKey, matchPcpImages, imageSelection, inspectImage } from '../../src/lib/pcpImageMatching.mjs';
const file = (name, extra={}) => ({name, size:58362, ...extra});
const row = (name) => ({raw_cells:Array.from({length:24},(_,i)=>i===23?name:'')});
test('Windows paths, case and leading zeroes preserve exact image identifier',()=>{
  assert.equal(imageFileKey('C:\\Imagens_Promob\\GAV00347453A.BMP'), 'GAV00347453A.BMP');
  const result=matchPcpImages([row('C:\\Imagens_Promob\\GAV00347453A.BMP'),row('GAV00347453A.BMP'),row('other.bmp')],[file('gav00347453a.bmp'),file('GAV00347454A.bmp')]);
  assert.equal(result.linkedPieces,2);assert.equal(result.unmatched.length,1);assert.deepEqual(result.missing,['OTHER.BMP']);
});
test('duplicate filenames from separate directories never choose a winner',()=>{
 const result=imageSelection([file('a.bmp',{webkitRelativePath:'a/a.bmp'}),file('A.BMP',{webkitRelativePath:'b/A.BMP'})]);
 assert.equal(result.accepted.length,0);assert.equal(result.conflicts.length,1);
});
test('optional incomplete selection, saved images, and unrelated files',()=>{
 const result=matchPcpImages([row('a.bmp'),row('b.bmp'),row('')],[],[{file_key:'A.BMP'}]);
 assert.equal(result.linkedPieces,1);assert.deepEqual(result.missing,['B.BMP']);assert.equal(result.noReference,1);
 assert.equal(imageSelection([file('photo.svg'),file('big.bmp',{size:11*1024*1024})]).rejected.length,2);
});
test('signature rejects renamed executable and hashes valid BMP bytes',async()=>{
 await assert.rejects(inspectImage(new File(['not an image'], 'a.bmp')));
 const bytes=new Uint8Array(32);bytes[0]=66;bytes[1]=77;
 const result=await inspectImage(new File([bytes],'a.bmp'));
 assert.equal(result.contentType,'image/bmp');assert.match(result.sha256,/^[0-9a-f]{64}$/);
});
