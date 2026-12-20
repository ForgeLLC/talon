#include <gio/gio.h>
#include <stdio.h>
#include <string.h>
#include <linux/input-event-codes.h>

#define SERVICE "org.freedesktop.portal.Desktop"
#define PATH "/org/freedesktop/portal/desktop"
#define REMOTE "org.freedesktop.portal.RemoteDesktop"
#define REQUEST "org.freedesktop.portal.Request"
#define SESSION "org.freedesktop.portal.Session"

typedef struct {
    GMainLoop *loop;
    const char *path;
    GVariant *data;
} Reply;

static gboolean timeout_cb(gpointer user) {
    g_main_loop_quit(user);
    return G_SOURCE_REMOVE;
}

static void response(GDBusConnection *connection, const gchar *sender,
                     const gchar *path, const gchar *interface, const gchar *signal,
                     GVariant *parameters, gpointer user) {
    (void)connection; (void)sender; (void)interface; (void)signal;
    Reply *reply = user;
    if (!reply->path || strcmp(path, reply->path)) return;
    guint code;
    GVariant *data;
    g_variant_get(parameters, "(u@a{sv})", &code, &data);
    if (!code) reply->data = data;
    else g_variant_unref(data);
    g_main_loop_quit(reply->loop);
}

static GVariant *request(GDBusConnection *bus, const char *method, GVariant *params) {
    g_autoptr(GMainLoop) loop = g_main_loop_new(NULL, FALSE);
    Reply reply = {loop, NULL, NULL};
    guint id = g_dbus_connection_signal_subscribe(bus, SERVICE, REQUEST, "Response",
        NULL, NULL, G_DBUS_SIGNAL_FLAGS_NONE, response, &reply, NULL);
    g_autoptr(GVariant) answer = g_dbus_connection_call_sync(bus, SERVICE, PATH,
        REMOTE, method, params, G_VARIANT_TYPE("(o)"), G_DBUS_CALL_FLAGS_NONE,
        5000, NULL, NULL);
    if (answer) {
        g_variant_get(answer, "(&o)", &reply.path);
        g_autoptr(GSource) timer = g_timeout_source_new_seconds(45);
        g_source_set_callback(timer, timeout_cb, loop, NULL);
        g_source_attach(timer, NULL);
        g_main_loop_run(loop);
        g_source_destroy(timer);
    }
    g_dbus_connection_signal_unsubscribe(bus, id);
    return reply.data;
}

static gboolean send_event(GDBusConnection *bus, const char *method, GVariant *params) {
    g_autoptr(GVariant) reply = g_dbus_connection_call_sync(bus, SERVICE, PATH, REMOTE,
        method, params, G_VARIANT_TYPE_UNIT, G_DBUS_CALL_FLAGS_NONE, 2000, NULL, NULL);
    return reply != NULL;
}

static gboolean press(GDBusConnection *bus, const char *session, const char *method, int key) {
    gboolean down = send_event(bus, method, g_variant_new("(oa{sv}iu)", session, NULL, key, 1u));
    gboolean up = send_event(bus, method, g_variant_new("(oa{sv}iu)", session, NULL, key, 0u));
    return down && up;
}

static gboolean perform(GDBusConnection *bus, const char *session, const char *action) {
    guint device = !strcmp(action, "type") ? 1u : 2u;
    GVariantBuilder options;
    g_variant_builder_init(&options, G_VARIANT_TYPE_VARDICT);
    g_variant_builder_add(&options, "{sv}", "types", g_variant_new_uint32(device));
    g_autoptr(GVariant) selected = request(bus, "SelectDevices",
        g_variant_new("(oa{sv})", session, &options));
    if (!selected) return FALSE;
    g_autoptr(GVariant) started = request(bus, "Start",
        g_variant_new("(osa{sv})", session, "", NULL));
    guint devices;
    if (!started || !g_variant_lookup(started, "devices", "u", &devices) ||
        (devices & device) != device) return FALSE;
    puts("READY");
    fflush(stdout);
    char line[520];
    if (!fgets(line, sizeof line, stdin) || strncmp(line, "GO ", 3)) return FALSE;
    char *text = line + 3;
    char *end = strchr(text, '\n');
    if (!end) return FALSE;
    *end = 0;
    if (device == 1) {
        if (!g_utf8_validate(text, -1, NULL) || !*text || g_utf8_strlen(text, -1) > 128)
            return FALSE;
        for (const char *p = text; *p; p = g_utf8_next_char(p))
            if (!g_unichar_isprint(g_utf8_get_char(p))) return FALSE;
        for (const char *p = text; *p; p = g_utf8_next_char(p)) {
            gunichar cp = g_utf8_get_char(p);
            int key = cp <= 0xff ? cp : 0x01000000u | cp;
            if (!press(bus, session, "NotifyKeyboardKeysym", key)) return FALSE;
        }
        return TRUE;
    }
    if (!strcmp(action, "click")) return press(bus, session, "NotifyPointerButton", BTN_LEFT);
    return send_event(bus, "NotifyPointerAxisDiscrete",
        g_variant_new("(oa{sv}ui)", session, NULL, 0u, !strcmp(action, "up") ? -3 : 3));
}

int main(int argc, char **argv) {
    const gchar *allowed[] = {"type", "click", "up", "down", NULL};
    if (argc != 2 || !g_strv_contains(allowed, argv[1])) return 2;
    g_autoptr(GDBusConnection) bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, NULL);
    if (!bus) return 1;
    GVariantBuilder options;
    g_variant_builder_init(&options, G_VARIANT_TYPE_VARDICT);
    g_autofree char *token = g_strdup_printf("talon_%u", g_random_int());
    g_variant_builder_add(&options, "{sv}", "session_handle_token", g_variant_new_string(token));
    g_autoptr(GVariant) created = request(bus, "CreateSession", g_variant_new("(a{sv})", &options));
    const char *session;
    if (!created || !g_variant_lookup(created, "session_handle", "&s", &session) ||
        !g_variant_is_object_path(session)) return 1;
    gboolean ok = perform(bus, session, argv[1]);
    g_autoptr(GVariant) closed = g_dbus_connection_call_sync(bus, SERVICE, session,
        SESSION, "Close", NULL, G_VARIANT_TYPE_UNIT, G_DBUS_CALL_FLAGS_NONE, 2000, NULL, NULL);
    return ok && closed ? 0 : 1;
}
