// The command and the MCP server names, in one place.
// These are the values this repo ships today. A final name is not chosen yet.
// package.json "bin" must list the same command names. The sync test checks the docs too.

/** package.json "bin". Every name runs dist/cli.js. */
export const CLI_BIN = {
  cosmic: 'dist/cli.js',
  starstead: 'dist/cli.js',
  lifecycle: 'dist/cli.js',
  'cosmic-lifecycle': 'dist/cli.js',
} as const

/** Command printed in docs, help hints, and errors. */
export const CLI_COMMAND: keyof typeof CLI_BIN = 'cosmic'

/** Bin name help uses when the program path ends with this name. */
export const CLI_ALIAS: keyof typeof CLI_BIN = 'lifecycle'

/** Bin name the Starstead rename added. Help uses it when the program path ends with this name. */
export const CLI_STARSTEAD: keyof typeof CLI_BIN = 'starstead'

/** Name `claude mcp add` uses in the quickstart, llms.txt, and the README. */
export const MCP_REGISTRATION_NAME = 'lifecycle'

/** Name sent in the MCP initialize handshake. */
export const MCP_HANDSHAKE_NAME = 'cosmic-lifecycle'
