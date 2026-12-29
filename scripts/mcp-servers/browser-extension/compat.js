// Added by build.mjs: makes the extension work in Edge and Chrome 96. It is
// written for current versions, and does nothing there.
if (Number(/Chrom(?:e|ium)\/(\d+)/.exec(navigator.userAgent)?.[1]) < 116) {
  // It awaits sendMessage(), which only took a callback before version 99:
  // reading a page failed.
  for (const api of [chrome.tabs, chrome.runtime]) {
    if (!api?.sendMessage) continue
    const sendMessage = api.sendMessage.bind(api)
    api.sendMessage = (...args) =>
      typeof args[args.length - 1] === 'function'
        ? sendMessage(...args)
        : new Promise((resolve, reject) => {
            sendMessage(...args, (answer) => {
              const error = chrome.runtime.lastError
              if (error) reject(new Error(error.message))
              else resolve(answer)
            })
          })
  }

  // They stop its background worker after 30 seconds without an event, and after
  // five minutes in any case. Only from version 116 on does the connection to Jan
  // count as one. An alarm starts the worker again, which then connects itself.
  if (chrome.alarms && typeof window === 'undefined') {
    chrome.alarms.onAlarm.addListener(() => {})
    chrome.runtime.onStartup.addListener(() => {})
    chrome.alarms.create('connect', { periodInMinutes: 0.1 })
  }

  // It opens pages in background tabs, and a screenshot of one never ended.
  // So the tab comes to the front first. In a minimised window that does not
  // help either: then the page is read without a picture.
  if (chrome.debugger) {
    const sendCommand = chrome.debugger.sendCommand.bind(chrome.debugger)
    chrome.debugger.sendCommand = (target, method, ...rest) => {
      const done = rest[rest.length - 1]
      if (method !== 'Page.captureScreenshot' || typeof done !== 'function') {
        return sendCommand(target, method, ...rest)
      }
      let answered = false
      const answer = (result) => {
        if (!answered) done(result)
        answered = true
      }
      setTimeout(answer, 5000, {})
      chrome.tabs.update(target.tabId, { active: true }, () => {
        void chrome.runtime.lastError
        sendCommand(target, method, rest[0], answer)
      })
    }
  }
}
