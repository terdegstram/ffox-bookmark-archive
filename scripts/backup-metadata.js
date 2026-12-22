import fs from 'node:fs/promises';
import path from 'node:path';

const output = path.resolve(process.argv[2] ?? 'output');
const destination = path.join(output, 'recovery', new Date().toISOString().replaceAll(':', '-'));
await fs.mkdir(destination, { recursive: true });
for (const name of ['manifest.json', 'manifest.json.bak', 'gallery.html']) {
  try { await fs.copyFile(path.join(output, name), path.join(destination, name)); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const images = await fs.readdir(path.join(output, 'screenshots'));
await fs.writeFile(path.join(destination, 'image-inventory.json'), JSON.stringify(images, null, 2));
console.log(`Metadata backup: ${destination}\nImage files inventoried: ${images.length}. Originals were not modified.`);
