using System;
using System.Diagnostics;
using System.IO;

class GalleryLauncher {
    static string Quote(string value) {
        // Windows command-line quoting, including trailing backslashes and quotes.
        var result = "\"";
        int slashes = 0;
        foreach (char c in value) {
            if (c == '\\') { slashes++; continue; }
            if (c == '"') { result += new string('\\', slashes * 2 + 1) + '"'; slashes = 0; continue; }
            result += new string('\\', slashes) + c; slashes = 0;
        }
        return result + new string('\\', slashes * 2) + '"';
    }
    static int Main(string[] args) {
        var root = AppDomain.CurrentDomain.BaseDirectory;
        var node = Path.Combine(root, "runtime", "node.exe");
        var cli = Path.Combine(root, "app", "src", "cli.js");
        var archive = Path.Combine(root, "output");
        if (!File.Exists(node) || !File.Exists(cli)) {
            Console.Error.WriteLine("Missing runtime or app files. Copy the complete package folder, not only the exe.");
            return 1;
        }
        string arguments;
#if SCANNER
        string command = "scan";
        int first = 0;
        if (args.Length > 0 && (args[0] == "scan" || args[0] == "profiles" || args[0] == "list" ||
            args[0] == "deferred" || args[0] == "resume-domain" || args[0] == "recover-lock" || args[0] == "deliver" || args[0] == "help")) {
            command = args[0];
            first = 1;
        }
        arguments = Quote(cli) + " " + command;
        if (command != "profiles" && command != "list" && command != "help") arguments += " --out " + Quote(archive);
        for (int i = first; i < args.Length; i++) arguments += " " + Quote(args[i]);
#else
        arguments = Quote(cli) + " gallery --out " + Quote(archive) + " --cookies-from-browser none";
        foreach (var arg in args) arguments += " " + Quote(arg);
#endif
        try {
            var info = new ProcessStartInfo(node, arguments);
            info.WorkingDirectory = Path.Combine(root, "app");
            info.UseShellExecute = false;
            var child = Process.Start(info);
            child.WaitForExit();
            return child.ExitCode;
        } catch (Exception error) {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}
