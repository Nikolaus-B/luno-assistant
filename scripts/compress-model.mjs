// Packs the Blender export with meshopt (EXT_meshopt_compression + quantization), ~3x smaller.
// Node names are kept (no prune/flatten/join): LunoScene relies on them.
// Usage: node scripts/compress-model.mjs <in.glb> <out.glb>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { statSync } from 'node:fs';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: node scripts/compress-model.mjs <in.glb> <out.glb>');
  process.exit(1);
}
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(input);
const names = doc.getRoot().listNodes().map((n) => n.getName()).sort().join();
await doc.transform(dedup(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
if (doc.getRoot().listNodes().map((n) => n.getName()).sort().join() !== names) throw new Error('node names changed');
await io.write(output, doc);
console.log(`compressed ${input} (${(statSync(input).size / 1024) | 0} KB) -> ${output} (${(statSync(output).size / 1024) | 0} KB)`);
