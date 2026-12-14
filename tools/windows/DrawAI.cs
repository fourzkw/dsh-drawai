// Small Windows entry point. Ship the same Node host used by the CLI, so
// terminal-free launches have exactly the same project and permission model.
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows.Forms;
using System.Reflection;

[assembly: AssemblyTitle("DrawAI")]
[assembly: AssemblyProduct("DrawAI Studio")]
[assembly: AssemblyDescription("DrawAI 本机工作台")]
[assembly: AssemblyCompany("DrawAI")]

internal static class DrawAI
{
    // Quote CommandLineToArgvW arguments including a trailing directory slash.
    static string Quote(string value)
    {
        var text = new StringBuilder("\"");
        int slash = 0;
        foreach (char c in value) {
            if (c == '\\') { ++slash; continue; }
            text.Append('\\', c == '"' ? slash * 2 + 1 : slash);
            text.Append(c);
            slash = 0;
        }
        return text.Append('\\', slash * 2).Append('"').ToString();
    }

    [STAThread]
    static int Main(string[] args)
    {
        bool check = Array.IndexOf(args, "--check") >= 0;
        try {
            string app = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "app");
            string runtime = Path.Combine(app, "runtime", "node.exe");
            string target = Path.Combine(app, "lib", "studio", check ? "cli.js" : "launch.js");
            if (!File.Exists(runtime) || !File.Exists(target))
                throw new Exception("请将整个 DrawAI 文件夹解压，再双击 DrawAI.exe。");
            if (Array.IndexOf(args, "--no-open") >= 0 || Array.IndexOf(args, "--help") >= 0)
                throw new Exception("终端模式请运行 app\\runtime\\node.exe app\\lib\\studio\\launch.js --help。");
            var info = new ProcessStartInfo {
                WorkingDirectory = app,
                FileName = runtime,
                Arguments = Quote(target) + (check ? " doctor" : " " + string.Join(" ", Array.ConvertAll(args, Quote))),
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true,
                StandardErrorEncoding = Encoding.UTF8, StandardOutputEncoding = Encoding.UTF8
            };
            info.EnvironmentVariables.Remove("NODE_PATH");
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            info.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
            using (var child = new Process()) {
                string message = "";
                child.StartInfo = info;
                child.ErrorDataReceived += (sender, e) => {
                    if (!String.IsNullOrWhiteSpace(e.Data) && !e.Data.StartsWith("[drawai]")) message = e.Data;
                };
                child.OutputDataReceived += (sender, e) => { };
                child.Start();
                child.BeginOutputReadLine();
                child.BeginErrorReadLine();
                child.WaitForExit();
                if (child.ExitCode != 0) throw new Exception(message.Length == 0 ?
                    "启动失败，请在此目录运行 drawai.cmd doctor 检查浏览器和导出环境。" : message.Substring(0, Math.Min(480, message.Length)));
            }
            return 0;
        } catch (Exception error) {
            if (!check) MessageBox.Show(error.Message, "DrawAI", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
