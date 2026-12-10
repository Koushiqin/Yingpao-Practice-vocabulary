import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export async function reportBrowserPhase(phase) {
  if (!process.connected) return;
  await new Promise((resolve, reject) => process.send({ browserVerification: phase }, error => {
    if (error) reject(error);
    else resolve();
  }));
}

export async function withBrowser(origin, workspace, verify) {
  const executable = process.env.VOCAB_BROWSER_PATH || [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  ].find(existsSync);
  if (!executable) {
    await reportBrowserPhase("startup-failed");
    throw new Error("Chrome, Chromium or Edge is required. Set VOCAB_BROWSER_PATH if it is installed elsewhere.");
  }

  const profile = join(workspace, "chrome");
  const launch = spawn(executable, [
    "--headless", "--disable-gpu", "--disable-background-networking", "--no-first-run",
    "--remote-debugging-port=0", "--user-data-dir=" + profile, "about:blank",
  ], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let browserLog = "";
  launch.stderr.on("data", chunk => { browserLog = (browserLog + chunk).slice(-4000); });
  let launchError;
  launch.on("error", error => { launchError = error; });
  const browserClosed = once(launch, "close").catch(() => {});
  let socket;
  let sequence = 0;
  const pending = new Map();
  const requests = [];
  let scenario = "Chrome 启动";
  let ready = false;

  async function until(label, check) {
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      if (launchError) throw launchError;
      if (launch.exitCode !== null || launch.signalCode !== null) throw new Error("Chrome exited");
      const result = await check();
      if (result) return result;
      await sleep(100);
    }
    throw new Error("Timed out waiting for " + label);
  }

  function command(method, params) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("DevTools command timed out: " + method));
      }, 5000);
      pending.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) reject(new Error(message.error.message));
        else resolve(message.result);
      });
      try {
        socket.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timer);
        pending.delete(id);
        reject(error);
      }
    });
  }

  async function respondToDialog(accept, action) {
    const opened = new Promise((resolve, reject) => {
      const listener = ({ data }) => {
        const message = JSON.parse(data);
        if (message.method !== "Page.javascriptDialogOpening") return;
        clearTimeout(timer);
        socket.removeEventListener("message", listener);
        command("Page.handleJavaScriptDialog", { accept }).then(() => resolve(message.params.message), reject);
      };
      const timer = setTimeout(() => {
        socket.removeEventListener("message", listener);
        reject(new Error("Browser confirmation dialog did not open"));
      }, 5000);
      socket.addEventListener("message", listener);
    });
    const [, message] = await Promise.all([action(), opened]);
    return message;
  }

  const buttonPresent = (label) => evaluate(label => Array.from(document.querySelectorAll("button"))
    .some(button => button.textContent.trim() === label), label);

  async function evaluate(callback, ...args) {
    const expression = "(" + callback.toString() + ")(..." + JSON.stringify(args) + ")";
    let result;
    try {
      result = await command("Runtime.evaluate", { expression, returnByValue: true });
    } catch (error) {
      if (/context.*(destroyed|not find)|Cannot find.*context/i.test(error.message)) return;
      throw error;
    }
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }

  async function navigate(path) {
    const marker = String(sequence);
    await evaluate(value => { window.vocabPreviousPage = value; }, marker);
    const result = await command("Page.navigate", { url: origin + path });
    assert.ok(!result.errorText, result.errorText);
    await until(path, () => evaluate((path, previous) =>
      window.vocabPreviousPage !== previous && location.pathname + location.search === path && document.readyState === "complete",
    path, marker));
  }

  const visible = (text) => until(text, () => evaluate(text => document.body?.innerText.includes(text), text));
  const row = (section, spelling, meaning) => until(spelling + " / " + meaning, () => evaluate(
    (section, spelling, meaning) => Array.from(document.querySelectorAll(section + " dt"))
      .some(term => term.textContent.trim() === spelling && term.nextElementSibling?.textContent.trim().startsWith(meaning)),
    section, spelling, meaning,
  ));

  async function click(label, scope = "body") {
    await until(label + " 可交互", () => evaluate((label, scope) => {
      const button = Array.from(document.querySelectorAll(scope + " button")).find(button =>
        (button.getAttribute("aria-label") === label || button.textContent.trim() === label) && !button.disabled);
      if (!button) return false;
      // SSR already renders the button. Wait until React attaches the target handler.
      const target = button.type === "submit" && button.form ? button.form : button;
      const propKey = Object.keys(target).find(key => key.startsWith("__reactProps$"));
      const handler = target === button ? "onClick" : "onSubmit";
      if (typeof target[propKey]?.[handler] !== "function") return false;
      button.click();
      return true;
    }, label, scope));
  }

  async function fill(name, value, selector = "input[name=" + name + "]") {
    await until(name + " 输入框", () => evaluate(selector => {
      const input = document.querySelector(selector);
      if (!input) return false;
      input.focus();
      input.select();
      return true;
    }, selector));
    if (value) {
      await command("Input.insertText", { text: value });
    } else {
      await command("Input.dispatchKeyEvent", { type: "keyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
      await command("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    }
  }

  async function api(path, data) {
    const response = await fetch(origin + path, {
      ...(data && { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }),
      signal: AbortSignal.timeout(15_000),
    });
    assert.ok(response.ok, response.status + " " + path);
    return response.json();
  }

  try {
    const debugPort = await until("DevTools port", async () => {
      const file = await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(error => {
        if (error.code !== "ENOENT") throw error;
      });
      return file?.match(/^\d+/)?.[0];
    });
    const targets = await fetch("http://127.0.0.1:" + debugPort + "/json/list", { signal: AbortSignal.timeout(5000) });
    const target = (await targets.json()).find(({ type }) => type === "page");
    assert.ok(target?.webSocketDebuggerUrl, "Chrome page target missing");
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await once(socket, "open", { signal: AbortSignal.timeout(5000) });
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      if (message.method === "Network.responseReceived") {
        const { url, status } = message.params.response;
      if (url.startsWith(origin + "/") && (new URL(url).pathname.includes("/api/") || status >= 400)) {
          requests.push(status + " " + new URL(url).pathname);
          if (requests.length > 16) requests.shift();
        }
      }
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    });
    await command("Network.enable");
    await command("Page.enable");
    ready = true;
    await reportBrowserPhase("ready");

    await verify({ until, command, respondToDialog, buttonPresent, evaluate, navigate, visible, row, click, fill, api,
      setScenario: value => { scenario = value; } });
  } catch (error) {
    if (!ready) await reportBrowserPhase("startup-failed").catch(() => {});
    let page;
    if (socket?.readyState === WebSocket.OPEN) {
      page = await evaluate(() => ({ path: location.pathname, text: document.body?.innerText.slice(0, 1800) })).catch(() => null);
    }
    console.error(scenario, page ?? "", "\nAPI responses:", requests.join(", "), "\nChrome:", browserLog);
    throw error;
  } finally {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ id: ++sequence, method: "Browser.close" }));
      socket.close();
    }
    const closed = await Promise.race([browserClosed.then(() => true), sleep(2500, false, { ref: false })]);
    if (!closed && launch.pid) {
      if (process.platform === "win32") spawnSync("taskkill.exe", ["/PID", String(launch.pid), "/T", "/F"], { windowsHide: true });
      else launch.kill();
      await browserClosed;
    }
  }
}
