// Spout sender for the desktop app (Windows only), loaded by app/main.js.
//
// The viewer sends its Spout picture as RGBA frames over a WebSocket (same protocol as
// tools/serve.py); main.js hands each frame to push(). A worker thread owns the SpoutDX sender
// (its D3D11 device must stay on one thread) and publishes the newest frame: if Spout is slower
// than the viewer, older frames are dropped.
//
// Plain N-API (ABI stable): one build works with every Electron version of the same architecture.
//
//   open(name) -> bool          start the sender (a transparent 1920x1080 picture right away, so
//                               the source is listed before the viewer sends anything)
//   push(buffer, w, h, topDown) copy a frame (w*h*4 bytes of RGBA) for the worker
//   stats() -> { ready, error, name (as published), received, sent, skipped, fps }
//   close()                     release the sender name and stop the worker

#define NAPI_VERSION 8
#include <node_api.h>

#include "spout2/SpoutDX.h"

#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace {

struct Frame {
  std::vector<unsigned char> px;
  unsigned w = 0, h = 0;
  bool topDown = true;
};

struct Sender {
  std::thread thread;
  std::mutex mu;
  std::condition_variable cv;
  Frame next, work;     // next: filled by push(); work: being sent by the worker
  bool hasNext = false;
  bool stopping = false;
  std::string name;
  std::string error;
  std::atomic<bool> ready{false};
  std::atomic<unsigned> received{0}, sent{0}, skipped{0};
  std::atomic<double> fps{0};

  void run() {
    spoutDX dx;
    if (!dx.OpenDirectX11()) { std::lock_guard<std::mutex> l(mu); error = "DirectX 11 indisponible"; return; }
    dx.SetSenderName(name.c_str());  // "<name>_1" when another sender has the name
    dx.SetSenderFormat(DXGI_FORMAT_R8G8B8A8_UNORM);
    { std::lock_guard<std::mutex> l(mu); name = dx.GetName(); }
    {
      std::vector<unsigned char> blank(1920 * 1080 * 4, 0);
      dx.SendImage(blank.data(), 1920, 1080);
    }
    ready = true;
    std::vector<unsigned char> flipped;
    auto last = std::chrono::steady_clock::now();
    bool first = true;
    for (;;) {
      {
        std::unique_lock<std::mutex> l(mu);
        cv.wait(l, [&] { return hasNext || stopping; });
        if (stopping) break;
        std::swap(next, work);
        hasNext = false;
      }
      const unsigned char* src = work.px.data();
      if (!work.topDown) {  // bottom row first (older viewers): flip so Spout gets it upright
        const size_t row = size_t(work.w) * 4;
        flipped.resize(work.px.size());
        for (unsigned y = 0; y < work.h; y++)
          std::memcpy(&flipped[y * row], &work.px[(work.h - 1 - y) * row], row);
        src = flipped.data();
      }
      dx.SendImage(src, work.w, work.h);
      sent++;
      const auto now = std::chrono::steady_clock::now();
      const double dt = std::chrono::duration<double>(now - last).count();
      last = now;
      if (!first && dt > 0) fps = fps * 0.9 + 0.1 / dt;
      first = false;
    }
    dx.ReleaseSender();
    dx.CloseDirectX11();
    ready = false;
  }
};

Sender* g = nullptr;

napi_value Bool(napi_env env, bool b) { napi_value v; napi_get_boolean(env, b, &v); return v; }
napi_value Undef(napi_env env) { napi_value v; napi_get_undefined(env, &v); return v; }

void Close() {
  if (!g) return;
  { std::lock_guard<std::mutex> l(g->mu); g->stopping = true; }
  g->cv.notify_all();
  if (g->thread.joinable()) g->thread.join();
  delete g;
  g = nullptr;
}

napi_value JsOpen(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  char name[256] = "Pangya Closet";
  size_t len = 0;
  if (argc >= 1) napi_get_value_string_utf8(env, argv[0], name, sizeof name, &len);
  Close();
  g = new Sender();
  g->name = name;
  g->thread = std::thread([s = g] { s->run(); });
  return Bool(env, true);
}

napi_value JsPush(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (!g || argc < 4) return Bool(env, false);
  void* data = nullptr;
  size_t size = 0;
  bool isBuf = false;
  napi_is_buffer(env, argv[0], &isBuf);
  if (isBuf) napi_get_buffer_info(env, argv[0], &data, &size);
  else {
    bool isTyped = false;
    napi_is_typedarray(env, argv[0], &isTyped);
    if (!isTyped) return Bool(env, false);
    napi_typedarray_type t; napi_value ab; size_t off;
    napi_get_typedarray_info(env, argv[0], &t, &size, &data, &ab, &off);
  }
  uint32_t w = 0, h = 0;
  bool topDown = true;
  napi_get_value_uint32(env, argv[1], &w);
  napi_get_value_uint32(env, argv[2], &h);
  napi_get_value_bool(env, argv[3], &topDown);
  if (!w || !h || w > 8192 || h > 8192 || size != size_t(w) * h * 4) return Bool(env, false);
  g->received++;
  {
    std::lock_guard<std::mutex> l(g->mu);
    if (g->hasNext) g->skipped++;  // replaces a frame not sent yet
    g->next.px.resize(size);
    std::memcpy(g->next.px.data(), data, size);
    g->next.w = w; g->next.h = h; g->next.topDown = topDown;
    g->hasNext = true;
  }
  g->cv.notify_one();
  return Bool(env, true);
}

void Set(napi_env env, napi_value obj, const char* k, napi_value v) { napi_set_named_property(env, obj, k, v); }
napi_value Num(napi_env env, double d) { napi_value v; napi_create_double(env, d, &v); return v; }
napi_value Str(napi_env env, const std::string& s) { napi_value v; napi_create_string_utf8(env, s.c_str(), s.size(), &v); return v; }

napi_value JsStats(napi_env env, napi_callback_info) {
  napi_value o;
  napi_create_object(env, &o);
  Set(env, o, "ready", Bool(env, g && g->ready));
  if (!g) return o;
  std::string err, name;
  { std::lock_guard<std::mutex> l(g->mu); err = g->error; name = g->name; }
  if (!err.empty()) Set(env, o, "error", Str(env, err));
  Set(env, o, "name", Str(env, name));
  Set(env, o, "received", Num(env, g->received));
  Set(env, o, "sent", Num(env, g->sent));
  Set(env, o, "skipped", Num(env, g->skipped));
  Set(env, o, "fps", Num(env, g->fps));
  return o;
}

napi_value JsClose(napi_env env, napi_callback_info) { Close(); return Undef(env); }

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor props[] = {
    { "open", nullptr, JsOpen, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "push", nullptr, JsPush, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "stats", nullptr, JsStats, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "close", nullptr, JsClose, nullptr, nullptr, nullptr, napi_default, nullptr },
  };
  napi_define_properties(env, exports, 4, props);
  napi_add_env_cleanup_hook(env, [](void*) { Close(); }, nullptr);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
