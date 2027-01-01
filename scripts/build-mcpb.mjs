// Builds the Claude Desktop extension: mcpb/out/cosmic-ai-<version>.mcpb
//
// Run `npm run build` first. This stages the published package files plus
// production dependencies, lists the server's tools by starting it on an empty
// home folder, writes the manifest, then validates and packs with the pinned
// mcpb CLI. The bundle runs `cosmic mcp`, the same read-only server the CLI ships.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const MCPB = '@anthropic-ai/mcpb@2.1.2'
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const stage = join(root, 'mcpb', 'stage')
const server = join(stage, 'server')
const out = join(root, 'mcpb', 'out')
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit' })

if (!existsSync(join(root, 'dist', 'cli.js'))) throw new Error('dist/cli.js is missing. Run npm run build first.')

rmSync(stage, { recursive: true, force: true })
mkdirSync(server, { recursive: true })
for (const f of [...pkg.files, 'package.json', 'package-lock.json']) cpSync(join(root, f), join(server, f), { recursive: true })
run('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], server)
cpSync(join(root, 'mcpb', 'icon.png'), join(stage, 'icon.png'))

// List tools from the staged copy, so the manifest matches what ships and a
// missing dependency fails here instead of on a customer's machine.
const home = mkdtempSync(join(tmpdir(), 'cosmic-mcpb-'))
const client = new Client({ name: 'build-mcpb', version: pkg.version })
try {
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [join(server, 'dist', 'cli.js'), 'mcp'],
    env: { ...process.env, LIFECYCLE_HOME: home },
    stderr: 'inherit',
  }))
  var { tools } = await client.listTools()
} finally {
  await client.close().catch(() => {})
  rmSync(home, { recursive: true, force: true })
}
if (!tools?.length) throw new Error('The staged server listed no tools.')

const manifest = JSON.parse(readFileSync(join(root, 'mcpb', 'manifest.template.json'), 'utf8'))
manifest.version = pkg.version
// The manifest list is a store-page summary: the first sentence of each description.
manifest.tools = tools.map((t) => ({ name: t.name, description: (t.description ?? '').split(/(?<=\.)\s/)[0] }))
writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')

mkdirSync(out, { recursive: true })
const file = join(out, `cosmic-ai-${pkg.version}.mcpb`)
run('npx', ['-y', MCPB, 'validate', join(stage, 'manifest.json')], root)
run('npx', ['-y', MCPB, 'pack', stage, file], root)
console.log(`\n${tools.length} tools. Wrote ${file}`)
