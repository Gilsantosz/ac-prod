import {describe,it,expect} from 'vitest';
import {splitPcpUploadFiles,mergePcpImageFiles} from './pcpUploadSelection.mjs';

describe('PCP combined file selection',()=>{
  it('recognizes the supported plan and image formats case-insensitively',()=>{
    const plans=['a.csv','b.XLSX','c.xls','d.tsv','e.txt','f.htm','g.HTML','h.xml'].map(name=>({name}));
    const images=['i.PNG','j.jpg','k.JPEG','l.bmp','m.webp'].map(name=>({name}));
    const other={name:'n.pdf'};
    expect(splitPcpUploadFiles([...plans,...images,other])).toEqual({plans,images,unsupported:[other]});
  });
  it('deduplicates reselection but preserves duplicate names in different folders for conflict review',()=>{
    const a={name:'same.png',webkitRelativePath:'first/same.png',size:100,lastModified:1};
    const copy={...a}; const b={...a,webkitRelativePath:'second/same.png'};
    expect(mergePcpImageFiles([a],[copy,b])).toEqual([a,b]);
  });
});
