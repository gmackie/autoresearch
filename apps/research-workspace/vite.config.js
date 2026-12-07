import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
// Import the icons actually used by Kumo without traversing the full icon barrel.
const specificIcons={name:'specific-phosphor-imports',enforce:'pre',transform(source,id){
  if(!id.includes('@cloudflare/kumo')||!source.includes('@phosphor-icons/react'))return;
  return source.replace(/import\s*\{([^}]+)\}\s*from\s*["']@phosphor-icons\/react["'];/g,(_,names)=>names.split(',').map(part=>{const name=part.trim().split(/\s+/)[0];return `import {${part.trim()}} from '@phosphor-icons/react/dist/csr/${name.replace(/Icon$/,'')}';`;}).join('\n'));
}};
export default defineConfig({plugins:[specificIcons,react(),tailwindcss()],build:{outDir:'dist'},server:{allowedHosts:true}});
