# Atrapa portalu RemoteDesktop i ScreenCast do testu sterowania pulpitem. Działa tylko w prywatnej sesji D-Bus.
# Każde wywołanie Notify* zapisuje jako wiersz JSON w pliku podanym jako pierwszy argument.
import json, os, sys
import dbus, dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

if os.environ.get('DBUS_SESSION_BUS_ADDRESS', '').endswith('/run/user/%d/bus' % os.getuid()):
    sys.exit('Odmawiam: to prawdziwa magistrala sesji')
DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
LOG = open(sys.argv[1], 'a', buffering=1)
log = lambda **kw: LOG.write(json.dumps(kw) + '\n')
SESSION = '/org/freedesktop/portal/desktop/session/atrapa/s1'


class Request(dbus.service.Object):
    @dbus.service.signal('org.freedesktop.portal.Request', signature='ua{sv}')
    def Response(self, code, results):
        pass


class Session(dbus.service.Object):
    @dbus.service.method('org.freedesktop.portal.Session')
    def Close(self):
        log(call='Close')


class Portal(dbus.service.Object):
    def answer(self, sender, options, results):
        path = '/org/freedesktop/portal/desktop/request/%s/%s' % (sender[1:].replace('.', '_'), options.get('handle_token', 'x'))
        req = Request(bus, path)
        def send():
            req.Response(dbus.UInt32(0), dbus.Dictionary(results, signature='sv'))
            req.remove_from_connection()
            return False
        GLib.timeout_add(20, send)
        return dbus.ObjectPath(path)

    @dbus.service.method('org.freedesktop.portal.RemoteDesktop', in_signature='a{sv}', out_signature='o', sender_keyword='sender')
    def CreateSession(self, options, sender=None):
        log(call='CreateSession')
        return self.answer(sender, options, {'session_handle': dbus.String(SESSION)})

    @dbus.service.method('org.freedesktop.portal.RemoteDesktop', in_signature='oa{sv}', out_signature='o', sender_keyword='sender')
    def SelectDevices(self, session, options, sender=None):
        log(call='SelectDevices', types=int(options.get('types', 0)), persist=int(options.get('persist_mode', 0)), token=str(options.get('restore_token', '')))
        return self.answer(sender, options, {})

    @dbus.service.method('org.freedesktop.portal.ScreenCast', in_signature='oa{sv}', out_signature='o', sender_keyword='sender')
    def SelectSources(self, session, options, sender=None):
        log(call='SelectSources', types=int(options.get('types', 0)))
        return self.answer(sender, options, {})

    @dbus.service.method('org.freedesktop.portal.RemoteDesktop', in_signature='osa{sv}', out_signature='o', sender_keyword='sender')
    def Start(self, session, parent, options, sender=None):
        log(call='Start')
        stream = dbus.Struct((dbus.UInt32(55), dbus.Dictionary({'position': dbus.Struct((0, 0), signature='ii'), 'size': dbus.Struct((1600, 900), signature='ii')}, signature='sv')), signature=None)
        return self.answer(sender, options, {'devices': dbus.UInt32(3), 'streams': dbus.Array([stream], signature='(ua{sv})'), 'restore_token': dbus.String('tok123')})

    @dbus.service.method('org.freedesktop.portal.RemoteDesktop', in_signature='oa{sv}udd')
    def NotifyPointerMotionAbsolute(self, session, options, stream, x, y):
        log(call='move', stream=int(stream), x=float(x), y=float(y))

    @dbus.service.method('org.freedesktop.portal.RemoteDesktop', in_signature='oa{sv}iu')
    def NotifyPointerButton(self, session, options, button, state):
        log(call='button', button=int(button), state=int(state))

    @dbus.service.method('org.freedesktop.portal.RemoteDesktop', in_signature='oa{sv}ui')
    def NotifyPointerAxisDiscrete(self, session, options, axis, steps):
        log(call='axis', axis=int(axis), steps=int(steps))

    @dbus.service.method('org.freedesktop.portal.RemoteDesktop', in_signature='oa{sv}iu')
    def NotifyKeyboardKeysym(self, session, options, keysym, state):
        log(call='keysym', keysym=int(keysym), state=int(state))


name = dbus.service.BusName('org.freedesktop.portal.Desktop', bus)
Portal(bus, '/org/freedesktop/portal/desktop')
Session(bus, SESSION)
print('ATRAPA GOTOWA', flush=True)
GLib.MainLoop().run()
