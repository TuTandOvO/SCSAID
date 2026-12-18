import {build} from 'esbuild';
await build({
    entryPoints:['browser.js'], bundle:true, format:'iife', platform:'browser', target:'es2020',
    minify:true, legalComments:'eof',
    outfile:process.argv[2] || '../../assets/chip-bigwig.js'
});
