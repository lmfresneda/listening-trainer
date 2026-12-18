importScripts('ai.js');

chrome.action.onClicked.addListener((tab) => {
  if (tab.id != null) chrome.tabs.sendMessage(tab.id, { cmd: 'toggle' }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || (msg.cmd !== 'judge' && msg.cmd !== 'models')) return;
  (msg.cmd === 'judge' ? globalThis.LTAI.judge(msg.ai, msg.payload) : globalThis.LTAI.models(msg.ai)).then(reply);
  return true;
});
