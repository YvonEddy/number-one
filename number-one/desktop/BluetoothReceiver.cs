using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using Windows.Devices.Bluetooth.Rfcomm;
using Windows.Devices.Radios;
using Windows.Foundation;
using Windows.Networking.Sockets;
using Windows.Storage.Streams;

internal static class BluetoothReceiver
{
    private const int Bluetooth = 32, Rfcomm = 3, StreamSocket = 1, BluetoothNamespace = 16;
    private const int MaxPacket = 8 * 1024 * 1024;
    private static readonly IntPtr InvalidSocket = new IntPtr(-1);
    private static readonly Guid ServiceId = new Guid("2d022db0-4b31-41fd-bce6-59a31064b533");

    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    private struct BluetoothAddress
    {
        public ushort Family;
        public ulong Address;
        public Guid Service;
        public uint Channel;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SocketAddress { public IntPtr Address; public int Length; }

    [StructLayout(LayoutKind.Sequential)]
    private struct ConnectionAddress
    {
        public SocketAddress Local, Remote;
        public int Type, Protocol;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Query
    {
        public int Size;
        [MarshalAs(UnmanagedType.LPWStr)] public string Name;
        public IntPtr Service, Version, Comment;
        public int Namespace;
        public IntPtr Provider, Context;
        public int ProtocolCount;
        public IntPtr Protocols, QueryString;
        public int AddressCount;
        public IntPtr Addresses;
        public int Flags;
        public IntPtr Blob;
    }

    [DllImport("ws2_32.dll")] private static extern int WSAStartup(ushort version, IntPtr data);
    [DllImport("ws2_32.dll")] private static extern int WSACleanup();
    [DllImport("ws2_32.dll")] private static extern int WSAGetLastError();
    [DllImport("ws2_32.dll")] private static extern int WSASetServiceW(ref Query service, int operation, int flags);
    [DllImport("ws2_32.dll")] private static extern IntPtr socket(int family, int type, int protocol);
    [DllImport("ws2_32.dll")] private static extern int bind(IntPtr handle, ref BluetoothAddress addr, int size);
    [DllImport("ws2_32.dll")] private static extern int getsockname(IntPtr handle, ref BluetoothAddress addr, ref int size);
    [DllImport("ws2_32.dll")] private static extern int listen(IntPtr handle, int backlog);
    [DllImport("ws2_32.dll")] private static extern IntPtr accept(IntPtr handle, IntPtr addr, IntPtr size);
    [DllImport("ws2_32.dll")] private static extern int closesocket(IntPtr handle);
    [DllImport("ws2_32.dll")] private static extern int setsockopt(IntPtr handle, int level, int option, ref int value, int size);
    [DllImport("ws2_32.dll")] private static extern int recv(IntPtr handle, [Out] byte[] data, int length, int flags);
    [DllImport("ws2_32.dll")] private static extern int send(IntPtr handle, byte[] data, int length, int flags);
    [DllImport("bthprops.cpl")] private static extern IntPtr BluetoothFindFirstRadio(ref int size, out IntPtr radio);
    [DllImport("bthprops.cpl")] private static extern bool BluetoothFindRadioClose(IntPtr search);
    [DllImport("bthprops.cpl")] private static extern int BluetoothGetRadioInfo(IntPtr radio, ref RadioInfo info);
    [DllImport("bthprops.cpl")] private static extern bool BluetoothIsConnectable(IntPtr radio);
    [DllImport("bthprops.cpl")] private static extern bool BluetoothEnableIncomingConnections(IntPtr radio, bool enable);
    [DllImport("bthprops.cpl")] private static extern bool BluetoothIsDiscoverable(IntPtr radio);
    [DllImport("bthprops.cpl")] private static extern bool BluetoothEnableDiscovery(IntPtr radio, bool enable);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct RadioInfo
    {
        public int Size;
        public ulong Address;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 248)] public string Name;
        public uint DeviceClass;
        public ushort LmpSubversion, Manufacturer;
    }

    private static T Wait<T>(IAsyncOperation<T> operation, int seconds=12)
    {
        WaitCompletion(operation,seconds);
        return operation.GetResults();
    }
    private static void WaitCompletion(IAsyncInfo operation,int seconds=12)
    {
        var limit=System.Diagnostics.Stopwatch.StartNew();
        while (operation.Status==AsyncStatus.Started)
        {
            if (limit.Elapsed.TotalSeconds>=seconds) { operation.Cancel(); throw new TimeoutException(); }
            Thread.Sleep(60);
        }
    }

    private static void TurnOnRadio()
    {
        var radios = Wait(Radio.GetRadiosAsync());
        bool usable = false;
        foreach (Radio radio in radios)
        {
            if (radio.Kind != RadioKind.Bluetooth) continue;
            if (radio.State == RadioState.On) return;
            if (radio.State != RadioState.Disabled) usable = true;
        }
        if (!usable) throw new IOException("Adaptateur Bluetooth indisponible.");
        if (Wait(Radio.RequestAccessAsync()) != RadioAccessStatus.Allowed)
            throw new IOException("Autorisation Bluetooth refusée par Windows.");
        foreach (Radio radio in radios)
        {
            if (radio.Kind == RadioKind.Bluetooth && radio.State != RadioState.Disabled &&
                Wait(radio.SetStateAsync(RadioState.On)) == RadioAccessStatus.Allowed) return;
        }
        throw new IOException("Adaptateur Bluetooth indisponible.");
    }

    private static IntPtr FindRadio()
    {
        int size = sizeof(int);
        IntPtr radio;
        IntPtr search = BluetoothFindFirstRadio(ref size, out radio);
        if (search == IntPtr.Zero) return IntPtr.Zero;
        BluetoothFindRadioClose(search);
        return radio;
    }

    private static ulong PrepareAdapter(ulong address)
    {
        IntPtr radio = FindRadio();
        if (radio == IntPtr.Zero) return address;
        try
        {
            if (!BluetoothIsConnectable(radio)) BluetoothEnableIncomingConnections(radio, true);
            if (address != 0) return address;
            var info = new RadioInfo { Size = Marshal.SizeOf(typeof(RadioInfo)) };
            return BluetoothGetRadioInfo(radio, ref info) == 0 ? info.Address : 0;
        }
        finally { CloseHandle(radio); }
    }

    private static int DiscoverWhilePairing()
    {
        IntPtr radio = FindRadio();
        if (radio == IntPtr.Zero) return 1;
        bool changed = false;
        try
        {
            if (!BluetoothIsConnectable(radio)) BluetoothEnableIncomingConnections(radio, true);
            if (!BluetoothIsDiscoverable(radio))
            {
                changed = BluetoothEnableDiscovery(radio, true);
                if (!changed) return 1;
            }
            using (Stream controls = Console.OpenStandardInput()) while (controls.ReadByte() >= 0) {}
            return 0;
        }
        finally
        {
            if (changed) BluetoothEnableDiscovery(radio, false);
            CloseHandle(radio);
        }
    }

    private static void Check(int result, string operation)
    {
        if (result != 0) throw new IOException(operation + " Bluetooth, erreur Windows " + WSAGetLastError() + ".");
    }

    private static void Read(IntPtr client, Stream output, int length)
    {
        var buffer = new byte[Math.Min(length, 16384)];
        while (length > 0)
        {
            int count = recv(client, buffer, Math.Min(length, buffer.Length), 0);
            if (count <= 0) throw new IOException("Connexion interrompue.");
            output.Write(buffer, 0, count);
            length -= count;
        }
    }

    private static void Receive(IntPtr client, Stream input, Stream output)
    {
        int timeout = 15000;
        setsockopt(client, 0xffff, 0x1006, ref timeout, sizeof(int));
        using (var header = new MemoryStream(4))
        {
            Read(client, header, 4);
            byte[] size = header.ToArray();
            uint length = ((uint)size[0] << 24) | ((uint)size[1] << 16) | ((uint)size[2] << 8) | size[3];
            if (length == 0 || length > MaxPacket) return;
            using (var packet = new MemoryStream((int)length))
            {
                Read(client, packet, (int)length);
                output.Write(size, 0, size.Length);
                packet.WriteTo(output);
                output.Flush();
            }
        }
        int result = input.ReadByte();
        if (result < 0) throw new EndOfStreamException();
        send(client, new byte[] { (byte)result }, 1, 0);
    }

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length==1 && args[0]=="--discover") return DiscoverWhilePairing();
        try { TurnOnRadio(); }
        catch (Exception error) { Console.Error.WriteLine(error.GetBaseException().Message); }
        int result=RunWinsock();
        if (result!=1) return result;
        var fallback=new Thread(()=>{result=RunWinRt();});
        fallback.SetApartmentState(ApartmentState.MTA);
        fallback.Start();
        fallback.Join();
        return result;
    }

    private static void Ready(Stream output, ulong address)
    {
        output.WriteByte(1);
        byte[] addressText = System.Text.Encoding.ASCII.GetBytes((PrepareAdapter(address) & 0xffffffffffffUL).ToString("X12"));
        output.Write(addressText, 0, addressText.Length);
        output.Flush();
    }

    private static int RunWinRt()
    {
        try
        {
            var provider=Wait(RfcommServiceProvider.CreateAsync(RfcommServiceId.FromUuid(ServiceId)));
            using (var listener=new StreamSocketListener())
            using (var input=Console.OpenStandardInput())
            using (var output=Console.OpenStandardOutput())
            {
                object transfer=new object();
                TypedEventHandler<StreamSocketListener,StreamSocketListenerConnectionReceivedEventArgs> handler=(sender,connection)=>{
                    using (var socket=connection.Socket)
                    {
                        lock (transfer)
                        {
                            try
                            {
                                using (var reader=new DataReader(socket.InputStream))
                                using (var writer=new DataWriter(socket.OutputStream))
                                {
                                    reader.ByteOrder=ByteOrder.BigEndian;
                                    if (Wait<uint>(reader.LoadAsync(4))!=4) return;
                                    uint length=reader.ReadUInt32();
                                    if (length==0 || length>MaxPacket || Wait<uint>(reader.LoadAsync(length),90)!=length) return;
                                    byte[] packet=new byte[length];
                                    reader.ReadBytes(packet);
                                    output.WriteByte((byte)(length>>24));
                                    output.WriteByte((byte)(length>>16));
                                    output.WriteByte((byte)(length>>8));
                                    output.WriteByte((byte)length);
                                    output.Write(packet,0,packet.Length);
                                    output.Flush();
                                    int ack=input.ReadByte();
                                    if (ack<0) return;
                                    writer.WriteByte((byte)ack);
                                    Wait<uint>(writer.StoreAsync());
                                }
                            }
                            catch (Exception) {}
                        }
                    }
                };
                listener.ConnectionReceived+=handler;
                var bindOperation=listener.BindServiceNameAsync(provider.ServiceId.AsString(),SocketProtectionLevel.BluetoothEncryptionWithAuthentication);
                WaitCompletion(bindOperation);
                bindOperation.GetResults();
                provider.StartAdvertising(listener);
                try { Ready(output,0); Thread.Sleep(Timeout.Infinite); }
                finally { provider.StopAdvertising(); listener.ConnectionReceived-=handler; }
            }
            return 0;
        }
        catch (Exception error)
        {
            var reason=error.GetBaseException();
            Console.Error.WriteLine("Récepteur Bluetooth Windows : "+reason.Message+" (0x"+reason.HResult.ToString("X8")+").");
            return 1;
        }
    }

    private static int RunWinsock()
    {
        IntPtr data = Marshal.AllocHGlobal(512);
        IntPtr listener = InvalidSocket;
        int addressSize = Marshal.SizeOf(typeof(BluetoothAddress));
        IntPtr addressBuffer = Marshal.AllocHGlobal(addressSize);
        IntPtr connection = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(ConnectionAddress)));
        IntPtr serviceId = Marshal.AllocHGlobal(16);
        Query query = new Query();
        bool registered = false;
        bool ready = false;
        try
        {
            if (WSAStartup(0x0202, data) != 0) throw new IOException("Winsock est indisponible.");
            listener = socket(Bluetooth, StreamSocket, Rfcomm);
            if (listener == InvalidSocket) Check(-1,"Ouverture du récepteur");
            int yes = 1;
            Check(setsockopt(listener, Rfcomm, unchecked((int)0x80000001), ref yes, sizeof(int)),"Authentification du récepteur");
            Check(setsockopt(listener, Rfcomm, 2, ref yes, sizeof(int)),"Chiffrement du récepteur");
            var address = new BluetoothAddress { Family = Bluetooth, Channel = uint.MaxValue };
            Check(bind(listener, ref address, addressSize),"Réservation du canal");
            Check(getsockname(listener, ref address, ref addressSize),"Lecture de l’adresse");
            Check(listen(listener, 2),"Écoute du canal");
            Marshal.StructureToPtr(address, addressBuffer, false);
            var endpoint = new SocketAddress { Address = addressBuffer, Length = addressSize };
            Marshal.StructureToPtr(new ConnectionAddress { Local = endpoint, Remote = endpoint, Type = StreamSocket, Protocol = Rfcomm }, connection, false);
            Marshal.StructureToPtr(ServiceId, serviceId, false);
            query = new Query { Size = Marshal.SizeOf(typeof(Query)), Name = "Number One", Service = serviceId,
                Namespace = BluetoothNamespace, AddressCount = 1, Addresses = connection };
            Check(WSASetServiceW(ref query, 0, 0),"Publication du service");
            registered = true;
            Stream input = Console.OpenStandardInput(), output = Console.OpenStandardOutput();
            Ready(output,address.Address);
            ready = true;
            while (true)
            {
                IntPtr client = accept(listener, IntPtr.Zero, IntPtr.Zero);
                if (client == InvalidSocket)
                {
                    int error=WSAGetLastError();
                    if (error==10064 || error==10053 || error==10054) continue;
                    throw new IOException("Réception Bluetooth Windows (" + error + ").");
                }
                try { Receive(client, input, output); }
                catch (EndOfStreamException) { return 0; }
                catch (IOException) {}
                finally { closesocket(client); }
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return ready?2:1;
        }
        finally
        {
            if (registered) WSASetServiceW(ref query, 2, 0);
            if (listener != InvalidSocket) closesocket(listener);
            WSACleanup();
            Marshal.FreeHGlobal(data);
            Marshal.FreeHGlobal(addressBuffer);
            Marshal.FreeHGlobal(connection);
            Marshal.FreeHGlobal(serviceId);
        }
    }
}
