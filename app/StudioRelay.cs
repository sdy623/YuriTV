using System;
using System.IO;
using System.Net;
using System.Net.Sockets;

// Both the desktop helper and the development PowerShell entry use the same
// fixed view-only command. No shell, caller-provided SSH options or key data.
public static class StudioRelay
{
    public static YuriSshRelay Start(string address)
    {
        if (address != "libresdr-yuri.local" &&
            (!IPAddress.TryParse(address, out var ip) || ip.AddressFamily != AddressFamily.InterNetwork
             || ip.ToString() != address))
            throw new ArgumentException("Invalid paired address.");

        string key = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            ".ssh", "libreyurituner_view");
        string ssh = Path.Combine(Environment.SystemDirectory, "OpenSSH", "ssh.exe");
        if (!File.Exists(key)) throw new FileNotFoundException("pairing");
        if (!File.Exists(ssh)) throw new FileNotFoundException("openssh");
        return new YuriSshRelay(0, ssh, new[] {
            "-F", "NUL", "-T", "-i", key,
            "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "PasswordAuthentication=no",
            "-o", "KbdInteractiveAuthentication=no", "-o", "StrictHostKeyChecking=yes",
            "-o", "HostKeyAlias=libresdr-yuri", "-o", "UpdateHostKeys=no", "-o", "ClearAllForwardings=yes",
            "-o", "ConnectTimeout=7", "-o", "ServerAliveInterval=10", "-o", "ServerAliveCountMax=3",
            "xilinx@" + address, "libreyurituner-view"
        });
    }

    public static void Run(string address)
    {
        if (!Console.IsInputRedirected || !Console.IsOutputRedirected) return;
        try
        {
            using var relay = Start(address);
            Console.WriteLine(relay.Port);
            Console.Out.Flush();
            // An EOF from the owning Python worker releases this job's relay.
            Console.ReadLine();
        }
        catch (FileNotFoundException ex) when (ex.Message == "pairing" || ex.Message == "openssh")
        {
            Console.WriteLine(ex.Message);
        }
        catch (ArgumentException) { Console.WriteLine("pairing"); }
        catch (SocketException) { Console.WriteLine("relay"); }
        catch (IOException) { /* Owner closed its pipes during startup. */ }
    }
}
