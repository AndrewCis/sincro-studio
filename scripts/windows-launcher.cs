using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Windows.Forms;

namespace SincroStudioLauncher
{
    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            try
            {
                string launcherPath = Assembly.GetExecutingAssembly().Location;
                string repositoryRoot = Path.GetDirectoryName(launcherPath);
                string entryPoint = Path.Combine(
                    repositoryRoot,
                    "dist",
                    "apps",
                    "desktop",
                    "src",
                    "main.js"
                );
                string pnpmStore = Path.Combine(repositoryRoot, "node_modules", ".pnpm");
                string electronPath = Directory.Exists(pnpmStore)
                    ? Directory
                        .EnumerateFiles(pnpmStore, "electron.exe", SearchOption.AllDirectories)
                        .FirstOrDefault(path => path.EndsWith(
                            Path.Combine("electron", "dist", "electron.exe"),
                            StringComparison.OrdinalIgnoreCase
                        ))
                    : null;

                if (electronPath == null || !File.Exists(entryPoint))
                {
                    MessageBox.Show(
                        "No se encontró la compilación de Sincro Studio.\n\n"
                        + "Conserva este ejecutable dentro de la carpeta del proyecto y ejecuta pnpm build.",
                        "Sincro Studio",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return;
                }

                Process.Start(new ProcessStartInfo
                {
                    FileName = electronPath,
                    Arguments = "\"" + entryPoint + "\"",
                    WorkingDirectory = repositoryRoot,
                    UseShellExecute = true
                });
            }
            catch (Exception error)
            {
                MessageBox.Show(
                    "No se pudo abrir Sincro Studio.\n\n" + error.Message,
                    "Sincro Studio",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
            }
        }
    }
}
