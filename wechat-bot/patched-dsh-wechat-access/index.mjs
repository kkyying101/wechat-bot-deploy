import { loadConfig, defaultConfigPath } from './lib/config.mjs';
import { WechatRuntime } from './lib/runtime.mjs';
import { makeTools } from './lib/tools.mjs';
import { checkSignal, noteLog } from './lib/util.mjs';
import { registerUi } from './lib/ui.mjs';
import { MemeLibrary } from './lib/memes.mjs';
import { MemeClassifier } from './lib/meme-classify.mjs';
import { recordManagedStartupFailure } from './lib/startup.mjs';

export const name = 'wechat-access';
export const inject = ['agents', 'tools', 'systemPrompt', 'llm'];

export async function apply(ctx, config = {}) {
  const configPath = config.configPath || defaultConfigPath();
  const logger = ctx.logger ?? console;

  let resolved;
  try {
    resolved = await loadConfig(configPath);
  } catch (error) {
    // 「还没配置」是可恢复的首次安装状态，不是插件坏了。
    // 面板照常挂出来，引导用户去填 agent-wechat 的 token。
    if (error?.code !== 'ENOENT') throw error;
    logger.warn?.('[dsh-wechat-access] 还没有配置文件：' + configPath + '。面板已打开，请在页面顶部生成配置，然后重载插件。');
    const disposeUi = registerUi(ctx, null, configPath);
    ctx.on('dispose', async () => { try { await disposeUi?.(); } catch (disposeError) { noteLog('dispose ui (bootstrap) failed: ' + String(disposeError?.stack ?? disposeError).slice(0, 2000)); } });
    return;
  }

  // 先挂一块「预注册」面板，再往下走。
  //
  // 这一行的存在是有教训的：原 QQ 版曾经把 registerUi 放在 runtime 构造之后，
  // 于是构造一旦抛异常，宿主把整个 bundle 记为 skipped，用户看到的是「插件没装」——
  // 连错误都看不到。面板先挂出来，后面就算失败也能在页面上显示原因。
  let earlyUi = null;
  try { earlyUi = registerUi(ctx, null, configPath); }
  catch (error) { logger.warn?.('[dsh-wechat-access] 预注册面板失败：' + String(error?.message ?? error)); }

  // 用宿主自己的消息工厂，保证消息身份格式和宿主一致。
  const { createUserMessage } = await import('@deepseek-ai/dsh-llm');
  if (typeof createUserMessage !== 'function') throw new Error('Harness 未提供 createUserMessage，请升级 Harness。');

  const runtime = new WechatRuntime(resolved, { ctx, createUserMessage, logger });

  // 表情包库放在归档旁边：重装插件不会丢。
  if (resolved.memes?.enabled !== false) {
    runtime.memes = new MemeLibrary({
      dataDir: resolved.dataDir,
      maxEntries: resolved.memes?.maxEntries ?? 5000,
      logger,
    });
    runtime.memes.init().catch(error => logger.warn?.('表情包图库初始化失败：' + error.message));
    if (resolved.memes?.visionClassify !== false) {
      runtime.classifier = new MemeClassifier(runtime, { logger });
      runtime.memes.init()
        .then(() => runtime.classifier.runOnce({ max: 6 }))
        .catch(error => logger.warn?.('表情包自动分类失败：' + error.message));
    }
  }

  // 正式面板接管：先撤掉预注册那块，避免同一位置出现两个卡片。
  try { await earlyUi?.(); } catch { /* 已销毁 */ }
  earlyUi = null;
  const disposeUi = registerUi(ctx, runtime, resolved.configPath ?? configPath);

  // 销毁必须每一步都有超时：一个卡住的 dispose 会让 fiber 永远 inactive，
  // 之后每次回复都报 "cannot get required service ... in inactive context"。
  ctx.on('dispose', async () => {
    const step = async (label, run, timeoutMs = 8000) => {
      try {
        await Promise.race([
          Promise.resolve().then(run),
          new Promise((resolve) => setTimeout(resolve, timeoutMs)),
        ]);
      } catch (error) {
        noteLog('dispose ' + label + ' failed: ' + String(error?.stack ?? error).slice(0, 2000));
      }
    };
    await step('ui', () => disposeUi?.());
    await step('runtime', () => runtime.stop());
  });

  const disposers = [];

  // 工具集必须能在热更新时重建：makeTools() 读的是 runtime.config，
  // 而 wx_generate_image 只在 image.enabled 时才注册。
  let toolDisposers = [];
  const registerTools = () => {
    for (const dispose of toolDisposers) { try { dispose?.(); } catch { /* 已销毁 */ } }
    toolDisposers = [];
    const definitions = makeTools(runtime);
    for (const definition of definitions) {
      toolDisposers.push(ctx.tools.register(definition));
    }
    runtime.registeredToolNames = definitions.map((d) => d.name);
  };
  runtime.reregisterTools = registerTools;
  disposers.push(() => {
    runtime.reregisterTools = null;
    for (const dispose of toolDisposers) { try { dispose?.(); } catch { /* 已销毁 */ } }
    toolDisposers = [];
  });

  try {
    registerTools();
    disposers.push(ctx.tools.guard(exec => runtime.access.guard(exec)));

    // 和 QQ 版不同：这里没有需要托管的客户端进程。
    // agent-wechat 的守护进程由用户/桌面端负责常驻，插件只是它的客户端。
    // 所以启动是「一段」而不是「先拉进程再等扫码」的两段式——
    // 唯一可能失败的是连不上守护进程或 token 不对，而这些都能在面板上看到。
    await runtime.start();
    if (runtime.connected) {
      logger.info?.(`微信接入已就绪：账号 ${runtime.client.accountId}；群聊回复模式 ${resolved.reply.group}。`);
    } else {
      logger.warn?.('微信尚未登录或守护进程未就绪；面板和 wx_status 仍可用，收发会在登录后自动恢复。');
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) dispose();
    await runtime.stop();
    throw error;
  }
}
