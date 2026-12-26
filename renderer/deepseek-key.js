'use strict';

(() => {
  const field = document.getElementById('deepseekKey');
  const save = document.getElementById('saveDeepseekKey');
  const remove = document.getElementById('removeDeepseekKey');
  const feedback = document.getElementById('deepseekKeyStatus');
  const api = window.netlifyWidget;

  function render(configured) {
    feedback.textContent = configured ? '已配置，网页同步失败时可读取密钥对应账户的余额。' : '可选。网页同步失败时可用官方接口读取余额。';
    remove.hidden = !configured;
  }

  async function change(action) {
    if (action === 'save' && !field.value.trim()) {
      feedback.textContent = '请先输入 DeepSeek API 密钥。';
      field.focus();
      return;
    }
    save.disabled = remove.disabled = true;
    try {
      feedback.textContent = action === 'save' ? '正在向 DeepSeek 验证密钥…' : '正在移除…';
      const result = action === 'save' ? await api.saveBalanceKey(field.value.trim()) : await api.removeBalanceKey();
      if (result.error) feedback.textContent = result.error;
      else { field.value = ''; render(result.configured); }
    } catch {
      feedback.textContent = '操作失败，请重试。';
    } finally {
      save.disabled = remove.disabled = false;
    }
  }

  save.addEventListener('click', () => change('save'));
  remove.addEventListener('click', () => change('remove'));
  document.getElementById('closeSettingsButton').addEventListener('click', () => { field.value = ''; });
  api.hasBalanceKey().then(render).catch(() => { feedback.textContent = '暂时无法读取密钥配置状态。'; });
})();
