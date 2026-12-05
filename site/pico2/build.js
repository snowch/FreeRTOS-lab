/* Build a separate physical Pico 2 firmware image. No emulator objects,
 * execution or results are involved in this linker path. */
const MAX_SOURCE = 65536;
const MAX_ELF = 2097152;
const FLASH_START = 0x10000000;
const FLASH_END = 0x10400000; // non-wireless Pico 2, 4 MiB XIP flash
const RAM_START = 0x20000000;
const RAM_END = 0x20082000; // RP2350 SRAM incl. scratch banks

const BOARD_CONFIG_SHA=Object.freeze({actual:'ce3df83281dcd5bfc38e3bc9d615e3b1020740fea413681ffcc79b3c52d9e164',model:'99f8b6ea135890fd0bbbd97e472ccbe0bde9d82086c55afc7f9f9b5560b436cc','actual-memory':'e9c3402af2785ed0bea9e8ac1c34bbb07d4f322f45bbc6b88bd2f1e54d4a4089'});
const BOARD_MEMORY_FIELDS=['staticAllocation','kernelProvidedStaticMemory','mallocFailedHook','stackWatermark'];
const WRAP_SYMBOLS=['__ctzdi2','malloc','calloc','realloc','free','sprintf','snprintf','vsnprintf','printf','vprintf','puts','putchar','getchar'];
// Actual physical-target command templates; the asset generator publishes
// these same arguments with the validated profile's includes and wraps.
const PICO2_BUILD_ARGV=Object.freeze({
    "compilePrefix":["-nostdinc"],
    "compileSuffix":["-Dmain=lesson_main","-c","/lesson.c","-o","/lesson.o"],
    "linkPrefix":["-melf32lriscv","--no-relax","-z","max-page-size=4096","--gc-sections","--require-defined=main","--require-defined=lesson_main"],
    "linkSuffix":["-T","/runtime.ld","/lesson.o","/runtime.o","-o","/firmware.elf"]
});
export function boardBuildCommands(profile){
    return {compile:[...PICO2_BUILD_ARGV.compilePrefix,...profile.includePaths.map(path=>'-I'+path),...PICO2_BUILD_ARGV.compileSuffix],
        link:[...PICO2_BUILD_ARGV.linkPrefix,...profile.wrapSymbols.map(name=>'--wrap='+name),...PICO2_BUILD_ARGV.linkSuffix]};
}


export function validateProfile(profile, token) {
    if (!profile || !['actual','model','actual-memory'].includes(token)) throw Error('Unsupported Pico 2 build profile');
    const prefix = `pico2-rv32/${token}/`;
    if (profile.headers !== prefix+'headers.json' || profile.runtime !== prefix+'runtime.o' ||
        profile.script !== prefix+'runtime.ld' || profile.kernelLinked !== (token!=='model') ||
        profile.configPath !== (token!=='model'?'/FreeRTOSConfig.h':'/model/lab_model.h') ||
        profile.configSha256!==BOARD_CONFIG_SHA[token] ||
        BOARD_MEMORY_FIELDS.some(field=>token==='actual-memory'?profile[field]!==true:Object.hasOwn(profile,field)) ||
        profile.consoleStartPolicy !== 'wait-for-usb-cdc-dtr' ||
        (token!=='model'?!/^[a-f0-9]{64}$/.test(profile.portAssemblySha256):profile.portAssemblySha256!==null) ||
        JSON.stringify(profile.includePaths)!==JSON.stringify(token!=='model'?['/headers','/FreeRTOS/include','/port','/']:['/headers','/model']) ||
        JSON.stringify(profile.wrapSymbols)!==JSON.stringify(WRAP_SYMBOLS))
        throw Error('Invalid pinned Pico 2 build profile');
    return profile;
}

function write(FS,path,data) {
    const slash=path.lastIndexOf('/');
    if(slash>0)FS.mkdirTree(path.slice(0,slash));
    FS.writeFile(path,data);
}

/** Check actual target and ABI before packaging. Flash load addresses differ
 * from virtual SRAM locations for initialized data; never use virtual addresses
 * to determine the UF2 payload. A file-backed executable flash entry is required. */
export function validateBoardElf(elf) {
    if (!(elf instanceof Uint8Array) || elf.length<52 || elf.length>MAX_ELF) throw Error('Invalid Pico 2 ELF size');
    const d=new DataView(elf.buffer,elf.byteOffset,elf.byteLength);
    const u16=offset=>d.getUint16(offset,true), u32=offset=>d.getUint32(offset,true);
    if(u32(0)!==0x464c457f||elf[4]!==1||elf[5]!==1||elf[6]!==1||u16(16)!==2||u16(18)!==243||u32(20)!==1||
       (u32(36)&~1)!==0||u16(40)!==52)throw Error('Expected Pico 2 ELF32 RISC-V ILP32 executable');
    const entry=u32(24), off=u32(28), size=u16(42), count=u16(44);
    if(entry%2||size!==32||count<1||count>64||off<52||off+size*count>elf.length)
        throw Error('Invalid Pico 2 ELF program headers');
    let entryCovered=false,flashStart=false,loadedBytes=0;
    const physicalRanges=[],virtualRanges=[];
    for(let i=0;i<count;i++){
        const p=off+i*size;
        if(u32(p)!==1)continue; // PT_LOAD
        const fileOff=u32(p+4),vaddr=u32(p+8),paddr=u32(p+12),filesz=u32(p+16),memsz=u32(p+20),flags=u32(p+24);
        if(filesz>memsz||fileOff+filesz>elf.length)throw Error('Invalid Pico 2 load segment');
        if(!memsz)continue;
        const flash=vaddr>=FLASH_START&&vaddr+memsz<=FLASH_END;
        const ram=vaddr>=RAM_START&&vaddr+memsz<=RAM_END;
        if(!flash&&!ram||virtualRanges.some(([a,b])=>vaddr<b&&vaddr+memsz>a))
            throw Error('Pico 2 virtual load segment outside target memory or overlapping');
        virtualRanges.push([vaddr,vaddr+memsz]);
        if(!filesz)continue; // BSS and stack are not flash payload
        if(paddr<FLASH_START||paddr+filesz>FLASH_END||physicalRanges.some(([a,b])=>paddr<b&&paddr+filesz>a)||
           (flash&&paddr!==vaddr))throw Error('Pico 2 physical load segment outside flash or overlapping');
        physicalRanges.push([paddr,paddr+filesz]);
        loadedBytes+=filesz;
        if(paddr===FLASH_START)flashStart=true;
        if(flash&&(flags&1)&&entry>=vaddr&&entry<vaddr+filesz)entryCovered=true;
    }
    if(!entryCovered||!flashStart)throw Error('Pico 2 startup entry is absent from executable flash');
    return {entry,loadedBytes};
}

export async function buildBoardFirmware({source,profile,token,bytes,createTcc,createLd,convert,log=()=>{},progress=()=>{}}) {
    if(typeof source!=='string'||!source.trim()||new TextEncoder().encode(source).length>MAX_SOURCE)
        throw Error('Enter 1 to 65536 UTF-8 bytes of editable C.');
    validateProfile(profile, token);
    const commands=boardBuildCommands(profile);
    // Factories imported from exact verified Blob bytes must not resolve
    // module-relative WASM URLs. The provided wasmBinary is authoritative.
    const options={noInitialRun:true,print:log,printErr:log,locateFile:name=>name};
    const headers=JSON.parse(new TextDecoder().decode(bytes.headers));
    if(!headers||typeof headers!=='object'||Array.isArray(headers)||Object.keys(headers).length>1000)
        throw Error('Invalid pinned Pico 2 headers');
    progress('compiling');
    const compiler=await createTcc({...options,wasmBinary:bytes.compiler});
    for(const [path,content] of Object.entries(headers)){
        if(typeof content!=='string'||!/^\/(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+\.h$/.test(path)||path.split('/').includes('..'))
            throw Error('Invalid pinned Pico 2 header path');
        write(compiler.FS,path,content);
    }
    write(compiler.FS,'/lesson.c',source);
    // The exact authored/edited C is written unchanged. The macro changes
    // only the entry symbol for the separate board startup/USB wrapper.
    let status=compiler.callMain(commands.compile);
    if(status)throw Error('Pico 2 C compiler exited '+status);
    const object=Uint8Array.from(compiler.FS.readFile('/lesson.o'));
    if(object.length<52||object.length>MAX_ELF)throw Error('Invalid Pico 2 compiler object size');
    const od=new DataView(object.buffer,object.byteOffset,object.byteLength);
    if(od.getUint32(0,true)!==0x464c457f||object[4]!==1||object[5]!==1||object[6]!==1||
       od.getUint16(16,true)!==1||od.getUint16(18,true)!==243||(od.getUint32(36,true)&~1)!==0)
        throw Error('Compiler did not emit a RISC-V ILP32 relocatable object');
    progress('linking');
    const linker=await createLd({...options,wasmBinary:bytes.linker});
    write(linker.FS,'/runtime.ld',bytes.script);
    write(linker.FS,'/runtime.o',bytes.runtime);
    write(linker.FS,'/lesson.o',object);
    status=linker.callMain(commands.link);
    if(status)throw Error('Pico 2 linker exited '+status);
    const elf=Uint8Array.from(linker.FS.readFile('/firmware.elf'));
    const layout=validateBoardElf(elf);
    progress('packaging');
    const uf2=convert(elf);
    if(!(uf2 instanceof Uint8Array)||uf2.length<=512||uf2.length%512||uf2.length>2*(FLASH_END-FLASH_START)+512)
        throw Error('Invalid Pico 2 UF2 output size');
    return {object,elf,uf2,...layout};
}
