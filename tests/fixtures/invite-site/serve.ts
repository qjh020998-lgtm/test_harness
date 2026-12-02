import { startInviteSite } from './server.ts'

/** 手动启动示例站点：`npm run site:invite`，用于浏览器工具与后续阶段联调。 */
const site = await startInviteSite({ port: Number(process.env.PORT ?? 0) })
console.log(`invite site listening on ${site.url}`)

const shutdown = async (): Promise<void> => {
  await site.close()
  process.exit(0)
}

process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
