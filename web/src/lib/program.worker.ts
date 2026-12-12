import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-singlefile-cjs-release-sync';
import initSqlJs from 'sql.js';
import sqliteUrl from 'sql.js/dist/sql-wasm.wasm?url';
import pythonRuntime from 'skulpt/dist/skulpt.min.js?raw';
import pythonLibrary from 'skulpt/dist/skulpt-stdlib.js?raw';

const limit = 16000;
async function sqlite(source: string) {
  const sql = await initSqlJs({ locateFile: () => sqliteUrl });
  const db = new sql.Database();
  try {
    db.run('PRAGMA hard_heap_limit=33554432; PRAGMA max_page_count=4096;');
    const lines: string[] = [];
    let length = 0;
    for (const statement of db.iterateStatements(source)) {
      const columns = statement.getColumnNames();
      if (columns.length) lines.push(columns.join('\t'));
      while (statement.step()) {
        const row = statement.get().map(v => v === null ? 'NULL' : String(v)).join('\t');
        lines.push(row);
        length += row.length + 1;
        if (length > limit) throw Error('Result exceeds 16,000 characters.');
      }
    }
    return lines.join('\n');
  } finally { db.close(); }
}

// The nested VM has no host object bindings. Python is translated inside it too.
async function evaluate(language: string, source: string) {
  const engine = await newQuickJSWASMModuleFromVariant(variant);
  const vm = engine.newContext();
  vm.runtime.setMemoryLimit(64 * 1024 * 1024);
  vm.runtime.setMaxStackSize(768 * 1024);
  const deadline = Date.now() + 3500;
  vm.runtime.setInterruptHandler(() => Date.now() > deadline);
  const run = (script: string) => {
    const result = vm.evalCode(script);
    if (result.error) {
      const error = vm.dump(result.error);
      result.error.dispose();
      throw Error(String(error?.message || error).slice(0,2000));
    }
    result.value.dispose();
  };
  try {
    run(`var self = globalThis, window = globalThis, __out = '';
      function __write(s) { if (__out.length + s.length > ${limit}) throw Error('Output limit exceeded.'); __out += s; }
      function print(...args) { __write(args.map(x => typeof x === 'object' ? JSON.stringify(x) : String(x)).join(' ') + '\\n'); }
      var console={log:print,info:print,error:print,warn:print};`);
    if (language === 'Python') {
      run(pythonRuntime);
      run(pythonLibrary);
      run(`Sk.configure({output:__write, __future__:Sk.python3, read:function(path){
        if(!Sk.builtinFiles || !Object.prototype.hasOwnProperty.call(Sk.builtinFiles.files,path)) throw Error('Module unavailable: '+path);
        return Sk.builtinFiles.files[path];
      }});
      try { Sk.importMainWithBody('<stdin>',false,${JSON.stringify(source)},false); } catch(e) { throw Error(String(e)); }`);
    } else run(source);
    const result = vm.unwrapResult(vm.evalCode(`String(__out).slice(0,${limit})`));
    try { return vm.getString(result); } finally { result.dispose(); }
  } finally { vm.dispose(); }
}

self.onmessage = async ({ data }) => {
  try {
    const { language, source } = data;
    if (typeof source !== 'string' || source.length > 100000) throw Error('Program too large.');
    const output = language === 'SQL' ? await sqlite(source) : await evaluate(language,source);
    self.postMessage({ output:output.slice(0,limit).trimEnd() });
  } catch (e: any) { self.postMessage({ error:String(e?.message || e).slice(0,2000) }); }
};
