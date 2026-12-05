import {createToolchain, compilerDiagnostics, CLANG_DRIVER_DEFAULT_ARGS} from '@live-codes/clang-wasm/toolchain';

export async function compile(files, progress) {
   progress("loading compiler");
   const toolchain = await createToolchain({baseUrl: new URL('./compiler-assets/',self.location.href)});
   const runtime = toolchain.runtime;
   progress("compiling");
   for (const [source,text] of Object.entries(files)) toolchain.addFile('lab/'+source,text);
   const clang = await runtime.getModule(runtime.assetUrls.clang);
   const lld = await runtime.getModule(runtime.assetUrls.lld);
   const objects=[];
   const resource=runtime.compilerConfig.resourceDir;
   const includes=[resource+'/include','/include/wasm32-wasi','/include'];
   const captured=await toolchain.lock(()=>toolchain.captureCompilerOutput(async ()=>{
      for (const source of Object.keys(files).filter(f=>f.endsWith('.c'))) {
         const out = 'lab/'+source.replaceAll('/','_')+'.o';
         await runtime.run(clang,true,'clang','-cc1','-triple','wasm32-wasi','-emit-obj','-disable-free',...CLANG_DRIVER_DEFAULT_ARGS,
           '-isysroot','/','-resource-dir',resource,...includes.flatMap(p=>['-internal-isystem',p]),
           '-Ilab/include','-Ilab','-ferror-limit','20','-O1','-fno-builtin','-std=c11','-o',out,'-x','c','lab/'+source);
         objects.push(out);
      }
      progress("linking");
      await runtime.run(lld,true,'wasm-ld',...objects,'-o','lab/app.wasm','--no-entry','--export=main','--export=__stack_pointer','--export-memory','--initial-memory=2097152','--max-memory=2097152');
      return Uint8Array.from(runtime.memfs.getFileContents('lab/app.wasm'));
   }));
   toolchain.dispose();
   if(captured.error) throw Error(compilerDiagnostics(captured.raw).join('\n')+'\n'+captured.error);
   return captured.result;
}
