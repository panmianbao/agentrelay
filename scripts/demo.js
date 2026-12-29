// Reproduce both examples without selecting a user's workspace or provider.
// Uses precisely the desktop's disposable-workspace paths, including cleanup.
import { fileURLToPath } from 'node:url';
import { demo } from '../desktop/service.cjs';
import experienceModule from '../desktop/team/experience.cjs';

const runtime = { exe: process.execPath, root: fileURLToPath(new URL('../', import.meta.url)) };
const controller = new AbortController();
const stop = () => controller.abort();
process.once('SIGINT', stop);
process.once('SIGTERM', stop);

try {
  const { data } = await experienceModule.experience(runtime, controller.signal);
  const sample = await demo(runtime, controller.signal);
  const events = sample.events.map(({ id, type }) => ({ id, type }));
  const at = events.find(e => e.type === 'claim.conflict')?.id;
  if (!at || !events.every(({ id }, index) => id === index + 1))
    throw new Error('未找到完整且连续的演示记录。');
  if (process.argv.includes('--json')) {
    // Deliberately exclude session IDs, local paths, credentials, task bodies and timestamps.
    console.log(JSON.stringify({ simulated: true, team: data, mcp: { conflict: at, events, status: sample.tasks[0].status } }));
  } else {
    console.log('离线演示 · 两个独立临时工作区 · 使用预设回复，不会连接 AI 账号');
    console.log('1. 读书会  ' + data.wrong + ' → ' + data.correction);
    console.log('   修正后  ' + data.right + '  ' + data.files.map(f => f.name).join(' + '));
    console.log('   ' + data.events + ' 条事件，' + data.checked + ' 项交付检查通过。');
    console.log('2. 文件占用  第 ' + at + ' 条事件提醒冲突，交接后验收通过。');
    for (const { id, type } of events) console.log('   #' + String(id).padStart(2, '0') + '  ' + type);
    console.log('E2E OK: ' + events.length + ' events, task verified, conflict warning demonstrated.');
    console.log('演示结束，临时工作区已清理。');
  }
} catch (e) {
  console.error(controller.signal.aborted ? '已停止演示。' : '演示未完成。' + e.message);
  process.exitCode = 1;
} finally {
  process.off('SIGINT', stop);
  process.off('SIGTERM', stop);
}
