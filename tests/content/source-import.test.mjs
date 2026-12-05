import assert from 'node:assert/strict';
import {test} from 'node:test';
import '../../site/source-import.js';

const {read,MAX_BYTES}=globalThis.CourseSourceImport;
const bytes=value=>typeof value==='string'?new TextEncoder().encode(value):Uint8Array.from(value);
function file(name,value,overrides={}){
    const content=bytes(value);
    return {name,size:content.byteLength,arrayBuffer:async()=>content.buffer,...overrides};
}
test('exact local C text, including Unicode, is retained',async()=>{
    const source='/* π */\nint main(void){return 0;}\n';
    assert.deepEqual(await read(file('main.C',source)),{source,name:'main.C',bytes:bytes(source).length,bom:false,newlineChanged:false});
    assert.equal((await read(file('main.c','a'.repeat(MAX_BYTES)))).source.length,MAX_BYTES);
});
test('intentional one BOM removal and textarea LF normalization are reported',async()=>{
    const raw='\uFEFF/* C */\r\nint main(void){\rreturn 0;\r\n}';
    const result=await read(file('main.c',raw));
    assert.equal(result.source,'/* C */\nint main(void){\nreturn 0;\n}');
    assert.equal(result.bytes,bytes(raw).length);
    assert.equal(result.bom,true);assert.equal(result.newlineChanged,true);
    assert.equal((await read(file('main.c','\uFEFF\uFEFFx'))).source,'\uFEFFx');
});
test('bounds and extension are checked before any byte read',async()=>{
    let reads=0;const arrayBuffer=async()=>{reads++;throw Error('must not read');};
    for(const f of [
        {name:'main.zip',size:1},{name:'empty.c',size:0},{name:'big.c',size:MAX_BYTES+1},
        {name:'invalid.c',size:0.5},{name:'x'.repeat(513)+'.c',size:1}
    ])await assert.rejects(read({...f,arrayBuffer}));
    assert.equal(reads,0);
});
test('reject malformed UTF-8, binary controls, whitespace and unreadable data',async()=>{
    for(const [input,pattern] of [
        [file('x.c',[0xc3,0x28]),/UTF-8/],
        [file('x.c','int\u0000main'),/control/],
        [file('x.c','\u0001'),/control/],
        [file('x.c',' \t\r\n'),/no source/],
        [file('x.c','\uFEFF'),/no source/],
        [file('x.c','x',{arrayBuffer:async()=>{throw Error('read error');}}),/Could not read/],
        [file('x.c','x',{size:2}),/size changed/]
    ])await assert.rejects(read(input),pattern);
    // Invalid C is still valid text; actual compiler reports syntax errors on Run.
    assert.equal((await read(file('x.c','not C at all'))).source,'not C at all');
});
