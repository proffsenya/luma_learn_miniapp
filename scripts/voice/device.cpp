#include "whisper.h"
#include <string>
#include <emscripten.h>

static whisper_context *ctx;
static std::string result;
extern "C" {
EMSCRIPTEN_KEEPALIVE int load_model(void *data, int size) {
    auto config = whisper_context_default_params();
    config.use_gpu = false;
    ctx = whisper_init_from_buffer_with_params(data, size, config);
    return ctx != nullptr;
}
EMSCRIPTEN_KEEPALIVE const char *recognize(float *samples, int count) {
    if (!ctx || count <= 0 || count > 96000) return nullptr;
    auto p = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    p.language = "en";
    p.n_threads = 1;
    p.no_context = true;
    p.single_segment = true;
    p.no_timestamps = true;
    p.print_realtime = p.print_progress = p.print_timestamps = false;
    p.temperature_inc = 0;
    p.greedy.best_of = 1;
    if (whisper_full(ctx, p, samples, count)) return nullptr;
    result.clear();
    for (int i=0; i<whisper_full_n_segments(ctx); ++i) result += whisper_full_get_segment_text(ctx, i);
    return result.c_str();
}
}
