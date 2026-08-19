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
        /**
         * Los argumentos se REENVÍAN, y eso decide si el modo motor existe.
         *
         * `Main()` no los recibía y `Arguments` sólo llevaba el punto de entrada, así que el
         * `--nle-engine` que manda el plugin de Resolve se perdía por el camino: se abría la
         * aplicación completa, con su ventana encima del montaje, que es justo lo que el modo motor
         * viene a evitar. Medido arrancándolo: el proceso salía sin el flag y con ventana.
         */
        private static void Main(string[] args)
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
                    // Cada argumento entre comillas: una ruta con espacios partida en dos llegaría
                    // como dos argumentos y Electron la ignoraría sin decir nada.
                    Arguments = string.Join(" ", new[] { "\"" + entryPoint + "\"" }
                        .Concat(args.Select(argumento => "\"" + argumento.Replace("\"", "\\\"") + "\""))),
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
