using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Setup
{
    private const string Name = "Number One";
    private const string RegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\NumberOneInventory";
    private static readonly string Programs = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
    private static readonly string Install = Path.Combine(Programs, Name);
    private static readonly string StartMenuLink = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Name + ".lnk");
    private static readonly string Settings = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), Name, "stock-location.txt");

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
#if UNINSTALL
            if (args.Length == 1 && args[0] == "--remove")
            {
                Uninstall();
                return 0;
            }
            if (MessageBox.Show("Désinstaller Number One ? Le registre et ses photos restent sur cet ordinateur.",
                Name, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 0;
            string temporary = Path.Combine(Path.GetTempPath(), "NumberOne-Uninstall-" + Guid.NewGuid().ToString("N") + ".exe");
            File.Copy(Application.ExecutablePath, temporary);
            Process.Start(new ProcessStartInfo(temporary, "--remove") { WorkingDirectory = Path.GetTempPath() });
#else
            if (!Environment.Is64BitOperatingSystem)
                throw new InvalidOperationException("Cette version nécessite Windows 64 bits.");
            if (MessageBox.Show("Installer Number One sur cet ordinateur ?", Name,
                MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 0;
            var existing = File.Exists(Settings) ? File.ReadAllText(Settings).Trim() :
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), Name);
            string storage = existing;
            if (MessageBox.Show("Dossier du registre et des photos :\n" + existing + "\n\nVoulez-vous choisir un autre dossier sur C: ou D: ?",
                Name, MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes)
            {
                using (var picker = new FolderBrowserDialog { Description = "Choisissez l’emplacement du dossier Number One", ShowNewFolderButton = true })
                {
                    if (picker.ShowDialog() != DialogResult.OK) return 0;
                    storage = String.Equals(Path.GetFileName(picker.SelectedPath), Name, StringComparison.OrdinalIgnoreCase)
                        ? picker.SelectedPath : Path.Combine(picker.SelectedPath, Name);
                    var drive = new DriveInfo(Path.GetPathRoot(storage));
                    if (drive.DriveType != DriveType.Fixed) throw new IOException("Choisissez un dossier sur un disque fixe de cet ordinateur.");
                }
            }
            Directory.CreateDirectory(storage);
            var probe = Path.Combine(storage, ".test-" + Guid.NewGuid().ToString("N"));
            using (new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose)) {}
            InstallFiles();
            Directory.CreateDirectory(Path.GetDirectoryName(Settings));
            var temporarySetting = Settings + "." + Guid.NewGuid().ToString("N");
            File.WriteAllText(temporarySetting, storage);
            if (File.Exists(Settings)) File.Replace(temporarySetting, Settings, null);
            else File.Move(temporarySetting, Settings);
            if (MessageBox.Show("Number One est installé. Ouvrir l’application maintenant ?", Name,
                MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes)
                Process.Start(new ProcessStartInfo(Path.Combine(Install, "Number One.exe")) { WorkingDirectory = Install });
#endif
            return 0;
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

#if UNINSTALL
    private static void Uninstall()
    {
        for (int attempt = 0; Directory.Exists(Install); attempt++)
        {
            try { Directory.Delete(Install, true); }
            catch (IOException) { if (attempt >= 8) throw new IOException("Fermez Number One, puis relancez la désinstallation."); Thread.Sleep(350); }
            catch (UnauthorizedAccessException) { if (attempt >= 8) throw; Thread.Sleep(350); }
        }
        if (File.Exists(StartMenuLink)) File.Delete(StartMenuLink);
        Registry.CurrentUser.DeleteSubKeyTree(RegistryPath, false);
        MessageBox.Show("Number One a été désinstallé. Les données locales sont conservées.", Name,
            MessageBoxButtons.OK, MessageBoxIcon.Information);
    }
#else
    private static void InstallFiles()
    {
        var staged = Path.Combine(Programs, "NumberOne-Staged-" + Guid.NewGuid().ToString("N"));
        var old = Path.Combine(Programs, "NumberOne-Old-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(staged);
        try
        {
            using (var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("NumberOne.Payload"))
            using (var archive = new ZipArchive(payload, ZipArchiveMode.Read))
                archive.ExtractToDirectory(staged);
            if (Directory.Exists(Install))
            {
                CheckNotRunning();
                Directory.Move(Install, old);
            }
            try { Directory.Move(staged, Install); }
            catch { if (Directory.Exists(old)) Directory.Move(old, Install); throw; }
            if (Directory.Exists(old)) { try { Directory.Delete(old, true); } catch (IOException) {} catch (UnauthorizedAccessException) {} }
            CreateShortcut();
            using (var entry = Registry.CurrentUser.CreateSubKey(RegistryPath))
            {
                entry.SetValue("DisplayName", Name);
                entry.SetValue("DisplayVersion", "1.18.0");
                entry.SetValue("InstallLocation", Install);
                entry.SetValue("DisplayIcon", Path.Combine(Install, "number-one.ico"));
                entry.SetValue("UninstallString", "\"" + Path.Combine(Install, "Uninstall.exe") + "\"");
                entry.SetValue("NoModify", 1);
                entry.SetValue("NoRepair", 1);
            }
        }
        finally
        {
            if (Directory.Exists(staged)) { try { Directory.Delete(staged, true); } catch (IOException) {} catch (UnauthorizedAccessException) {} }
        }
    }

    private static void CheckNotRunning()
    {
        foreach (var p in Process.GetProcessesByName("Number One"))
        {
            using (p)
            {
                try
                {
                    if (String.Equals(p.MainModule.FileName, Path.Combine(Install, "Number One.exe"), StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("Fermez Number One avant d’installer la nouvelle version.");
                }
                catch (System.ComponentModel.Win32Exception) {}
            }
        }
    }

    private static void CreateShortcut()
    {
        Directory.CreateDirectory(Path.GetDirectoryName(StartMenuLink));
        var type = Type.GetTypeFromProgID("WScript.Shell", true);
        dynamic shell = Activator.CreateInstance(type);
        dynamic link = shell.CreateShortcut(StartMenuLink);
        link.TargetPath = Path.Combine(Install, "Number One.exe");
        link.WorkingDirectory = Install;
        link.IconLocation = Path.Combine(Install, "number-one.ico") + ",0";
        link.Description = "Inventaire hors ligne de Number One";
        link.Save();
        Marshal.FinalReleaseComObject(link);
        Marshal.FinalReleaseComObject(shell);
    }
#endif
}
