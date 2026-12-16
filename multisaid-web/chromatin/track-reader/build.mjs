import {build} from 'esbuild';
const local=process.argv[2]==='--atac';
await build({
    entryPoints:[local?'local-signal.js':'browser.js'], bundle:true, format:'iife', platform:'browser', target:'es2020',
    minify:true, legalComments:'eof',
    ...(local ? {
        banner:{js:'/*! Third-party licenses: /assets/chip-bigwig-licenses.txt */'},
        outfile:process.argv[3] || '../../shared_web/assets/atac-bigwig.js'
    } : {outfile:process.argv[2] || '../../assets/chip-bigwig.js'})
});
