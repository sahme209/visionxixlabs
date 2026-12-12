// A tiny Windows service for the V19 Runner for Windows test (.github/workflows/windows-runner.yml): it answers
// plain HTTP on a loopback port with the folder it runs from, so the test can see which release is live.
// "--crash" makes it exit a second after starting, so the test can watch the runner switch back.
using System;
using System.Net;
using System.Net.Sockets;
using System.ServiceProcess;
using System.Text;
using System.Threading;

public class V19TestService : ServiceBase
{
    private readonly string[] argv;
    private TcpListener listener;

    public V19TestService(string[] args) { ServiceName = "V19TestService"; argv = args; }

    protected override void OnStart(string[] args)
    {
        if (Array.IndexOf(argv, "--crash") >= 0) new Thread(() => { Thread.Sleep(1000); Environment.Exit(3); }).Start();
        int port = 9090;
        int i = Array.IndexOf(argv, "--port");
        if (i >= 0 && i + 1 < argv.Length) port = int.Parse(argv[i + 1]);
        listener = new TcpListener(IPAddress.Loopback, port);
        listener.Start();
        new Thread(Serve) { IsBackground = true }.Start();
    }

    private void Serve()
    {
        while (true)
        {
            try
            {
                using (TcpClient client = listener.AcceptTcpClient())
                {
                    NetworkStream stream = client.GetStream();
                    stream.Read(new byte[4096], 0, 4096);
                    string body = "v19-test-service " + AppDomain.CurrentDomain.BaseDirectory;
                    byte[] bytes = Encoding.UTF8.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\nContent-Length: " + Encoding.UTF8.GetByteCount(body) + "\r\n\r\n" + body);
                    stream.Write(bytes, 0, bytes.Length);
                }
            }
            catch { return; }
        }
    }

    protected override void OnStop() { try { listener.Stop(); } catch { } }

    public static void Main(string[] args) { ServiceBase.Run(new V19TestService(args)); }
}
