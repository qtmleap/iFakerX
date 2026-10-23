export async function launchOwnApp({ document, browser, fallback }) {
  try {
    const reply = await browser.runtime.sendNativeMessage('jp.qleap.ifakerx', {
      channel: 'ifakerx-private-launch-probe', action: 'open-own-app', version: 1,
    });
    document.documentElement.dataset.privateLaunch = `${reply?.stage || 'invalid-response'}:${reply?.accepted === true}`;
    if (reply?.accepted === true) return;
  } catch {
    document.documentElement.dataset.privateLaunch = 'native-message-failed:false';
  }
  fallback('jp.qleap.ifakerx://settings');
}
