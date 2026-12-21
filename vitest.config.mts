import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
    resolve: {
        // Same "@/..." import alias as tsconfig.json
        alias: [{ find: /^@\//, replacement: fileURLToPath(new URL('./', import.meta.url)) }],
    },
    test: {
        include: ['tests/**/*.test.ts'],
        environment: 'node',
        mockReset: true,
        restoreMocks: true,
        unstubEnvs: true,
        unstubGlobals: true,
    },
})
