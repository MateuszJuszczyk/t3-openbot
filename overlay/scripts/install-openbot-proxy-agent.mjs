#!/usr/bin/env node
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const repoRoot = NodePath.join(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const proxyScript = NodePath.join(repoRoot, "scripts/openbot-proxy.mjs");
// oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone script has no Effect runtime.
const platform = process.platform;
const uninstall = process.argv.includes("--uninstall");

const quoteSystemdArg = (value) =>
  `"${value
    .replace(/\\/g, () => "\\\\")
    .replace(/"/g, () => '\\"')
    .replace(/%/g, () => "%%")
    .replace(/\$/g, () => "$$")}"`;

const runSystemctl = (args, options = {}) =>
  NodeChildProcess.spawnSync("systemctl", ["--user", ...args], {
    encoding: "utf8",
    ...options,
  });

const systemctlError = (result) =>
  (result.error?.message ?? result.stderr ?? "").trim() ||
  (result.signal ? `terminated by ${result.signal}` : `exit ${result.status}`);

if (platform === "linux") {
  const unitName = "t3-openbot-proxy.service";
  const xdgConfigHome = process.env.XDG_CONFIG_HOME;
  const configHome =
    xdgConfigHome && NodePath.isAbsolute(xdgConfigHome)
      ? xdgConfigHome
      : NodePath.join(NodeOS.homedir(), ".config");
  const unitPath = NodePath.join(configHome, "systemd/user", unitName);
  const xdgDataHome = process.env.XDG_DATA_HOME;
  const dataHome =
    xdgDataHome && NodePath.isAbsolute(xdgDataHome)
      ? xdgDataHome
      : NodePath.join(NodeOS.homedir(), ".local/share");
  const miseDataDir = process.env.MISE_DATA_DIR || NodePath.join(dataHome, "mise");
  const miseNodeInstalls = NodePath.resolve(miseDataDir, "installs/node") + NodePath.sep;
  const miseShim = NodePath.join(miseDataDir, "shims/node");
  // The shim fails when mise sets node only for a project, so try it the way systemd runs it:
  // from the home folder, without the shell's PATH.
  const shimWorks = () =>
    NodeChildProcess.spawnSync(miseShim, ["--version"], {
      cwd: NodeOS.homedir(),
      env: { HOME: NodeOS.homedir(), PATH: "/usr/local/bin:/usr/bin:/bin" },
      stdio: "ignore",
    }).status === 0;
  const nodePath =
    process.execPath.startsWith(miseNodeInstalls) && shimWorks() ? miseShim : process.execPath;

  if (uninstall) {
    runSystemctl(["disable", "--now", unitName], { stdio: "ignore" });
    NodeFS.rmSync(unitPath, { force: true });
    const reload = runSystemctl(["daemon-reload"]);
    if (reload.error || reload.status !== 0) {
      console.warn(`Warning: systemctl --user daemon-reload failed: ${systemctlError(reload)}`);
    }
    console.log(`Removed ${unitPath}`);
    process.exit(0);
  }

  const unit = `[Unit]
Description=T3 OpenBot local CORS proxy
After=network.target

[Service]
Type=simple
ExecStart=${quoteSystemdArg(nodePath)} ${quoteSystemdArg(proxyScript)}
Restart=always
RestartSec=2

[Install]
WantedBy=default.target
`;

  NodeFS.mkdirSync(NodePath.dirname(unitPath), { recursive: true });
  NodeFS.writeFileSync(unitPath, unit);
  console.log(`Wrote ${unitPath}`);

  for (const args of [["daemon-reload"], ["enable", unitName], ["restart", unitName]]) {
    const result = runSystemctl(args);
    if (result.error || result.status !== 0) {
      console.error(`systemctl --user ${args.join(" ")} failed: ${systemctlError(result)}`);
      process.exit(result.status ?? 1);
    }
  }
  console.log(`Started ${unitName}; it starts again at every login.`);
  console.log(`Logs: journalctl --user -u ${unitName}`);
} else if (platform === "darwin") {
  const label = "local.t3-openbot.proxy";
  const plistPath = NodePath.join(NodeOS.homedir(), "Library/LaunchAgents", `${label}.plist`);
  const logPath = NodePath.join(NodeOS.homedir(), "Library/Logs/t3-openbot-proxy.log");
  const domain = `gui/${process.getuid()}`;

  // Fails when the agent is not loaded, which is fine for both install and uninstall.
  const unload = () =>
    NodeChildProcess.spawnSync("launchctl", ["bootout", `${domain}/${label}`], { stdio: "ignore" });

  // A versioned Homebrew Cellar path disappears on the next node upgrade; its bin link does not.
  const nodePath =
    ["/opt/homebrew/bin/node", "/usr/local/bin/node"].find(
      (path) => NodeFS.existsSync(path) && NodeFS.realpathSync(path) === process.execPath,
    ) ?? process.execPath;

  if (uninstall) {
    unload();
    NodeFS.rmSync(plistPath, { force: true });
    console.log(`Removed ${plistPath}`);
    process.exit(0);
  }

  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${nodePath}</string>
    <string>${proxyScript}</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${logPath}</string>
  <key>StandardErrorPath</key><string>${logPath}</string>
</dict>
</plist>
`;

  NodeFS.mkdirSync(NodePath.dirname(plistPath), { recursive: true });
  NodeFS.writeFileSync(plistPath, plist);
  console.log(`Wrote ${plistPath}`);
  unload();
  let loaded = NodeChildProcess.spawnSync("launchctl", ["bootstrap", domain, plistPath], {
    encoding: "utf8",
  });
  // bootout returns before the old job is gone, so the first bootstrap can lose that race.
  for (let attempt = 0; loaded.status !== 0 && attempt < 5; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    loaded = NodeChildProcess.spawnSync("launchctl", ["bootstrap", domain, plistPath], {
      encoding: "utf8",
    });
  }
  if (loaded.status !== 0) {
    console.error(`launchctl could not start ${label}: ${loaded.stderr.trim()}`);
    process.exit(1);
  }
  console.log(`Started ${label}; it starts again at every login.`);
  console.log(`Logs: ${logPath}`);
} else if (platform === "win32") {
  const taskName = "t3-openbot-proxy";
  const logPath = NodePath.join(
    process.env.LOCALAPPDATA || NodePath.join(NodeOS.homedir(), "AppData/Local"),
    "t3-openbot-proxy.log",
  );

  // PowerShell also ends a single-quoted string at a curly quote.
  const quotePowerShell = (value) => `'${value.replace(/['‘’‚‛]/g, "$&$&")}'`;

  const runPowerShell = (script) => {
    const result = NodeChildProcess.spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'
try {
${script}
} catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`,
      ],
      // PowerShell 7 passes on a module path that breaks Windows PowerShell.
      { encoding: "utf8", env: { ...process.env, PSModulePath: undefined }, windowsHide: true },
    );
    if (result.error || result.status !== 0) {
      const reason = (result.error?.message ?? result.stderr).trim();
      console.error(`Task Scheduler setup failed: ${reason || `exit ${result.status}`}`);
      process.exit(1);
    }
  };

  // Also stops a connector that was started by hand: it would keep the port.
  const remove = `
Get-ScheduledTask -TaskPath '\\' -TaskName '${taskName}' -ErrorAction SilentlyContinue | ForEach-Object {
  $_ | Stop-ScheduledTask
  $_ | Unregister-ScheduledTask -Confirm:$false
}
for ($i = 0; $running = Get-CimInstance Win32_Process -Filter "Name = 'node.exe' AND CommandLine LIKE '%openbot-proxy.mjs%'"; $i++) {
  if ($i -eq 20) { throw "could not stop the running connector (process $($running.ProcessId))" }
  $running | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Milliseconds 250
}`;

  if (uninstall) {
    runPowerShell(remove);
    // Windows can hold the log for a moment after the connector stops; only recursive retries.
    NodeFS.rmSync(logPath, { force: true, recursive: true, maxRetries: 10 });
    console.log(`Removed scheduled task ${taskName} and ${logPath}`);
    process.exit(0);
  }

  // conhost passes quotes on to cmd only around a path with spaces, so escape the others.
  const quoteCmd = (path) => (/\s/.test(path) ? `"${path}"` : path.replace(/[&^()]/g, "^$&"));
  // conhost --headless runs a console program without a window. cmd only adds the log; the
  // redirect comes first because cmd drops the outer quotes of a command that starts with one.
  const args = `--headless cmd.exe /d /c >> ${quoteCmd(logPath)} 2>&1 ${quoteCmd(process.execPath)} ${quoteCmd(proxyScript)}`;

  // Restart on failure ignores a killed process. The repeating trigger does not: every minute it
  // starts the connector, unless it is still running. Priority 5 is normal; tasks default to below
  // normal, which slows down local voice.
  runPowerShell(`${remove}
$user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$action = New-ScheduledTaskAction -Execute conhost.exe -Argument ${quotePowerShell(args)}
$triggers = @(
  New-ScheduledTaskTrigger -AtLogOn -User $user
  New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)
)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit 0 -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Priority 5
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName '${taskName}' -Description 'T3 OpenBot local CORS proxy' -Action $action -Trigger $triggers -Settings $settings -Principal $principal | Out-Null
Start-ScheduledTask -TaskName '${taskName}'`);
  console.log(`Started scheduled task ${taskName}; it starts again at every login.`);
  console.log(`Logs: ${logPath}`);
} else {
  console.error(`Unsupported platform for proxy service install: ${platform}`);
  process.exit(1);
}
