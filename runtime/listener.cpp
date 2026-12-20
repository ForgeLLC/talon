#include <whisper.h>
#include <cstdio>
#include <cstdint>
#include <fcntl.h>
#include <io.h>
#include <memory>
#include <string>
#include <vector>

int main() {
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
    auto settings = whisper_context_default_params();
    settings.use_gpu = true;
    std::unique_ptr<whisper_context, decltype(&whisper_free)> engine(
        whisper_init_from_file_with_params("turbo.bin", settings), whisper_free);
    if (!engine) return 1;
    auto params = whisper_full_default_params(WHISPER_SAMPLING_BEAM_SEARCH);
    params.language = "tr";
    params.print_progress = params.print_realtime = params.print_timestamps = false;
    params.no_timestamps = params.no_context = params.suppress_blank = true;
    params.beam_search.beam_size = 2;
    params.greedy.best_of = 1;
    params.temperature_inc = 0;
    params.n_threads = 4;

    std::uint32_t count = 0;
    while (std::fread(&count, sizeof count, 1, stdin) == 1) {
        const bool preview = (count & 0x80000000u) != 0;
        const bool automatic = (count & 0x40000000u) != 0;
        count &= 0x3fffffffu;
        params.strategy = preview ? WHISPER_SAMPLING_GREEDY : WHISPER_SAMPLING_BEAM_SEARCH;
        params.language = automatic ? "auto" : "tr";
        params.initial_prompt = automatic ? nullptr : "Talon, Windows, Chrome. Türkçe masaüstü komutları, sekme, pencere, dosya, klasör, paragraf, metin, imleç.";
        if (count < 1600 || count > 720000) return 2;
        std::vector<std::int16_t> raw(count);
        if (std::fread(raw.data(), sizeof(std::int16_t), count, stdin) != count) return 3;
        std::vector<float> pcm(count);
        for (std::size_t i=0; i<count; ++i) pcm[i] = raw[i] / 32768.0f;
        if (whisper_full(engine.get(), params, pcm.data(), static_cast<int>(count))) return 4;
        std::string out;
        for(int i=0;i<whisper_full_n_segments(engine.get());++i) out+=whisper_full_get_segment_text(engine.get(),i);
        if(out.size()>6000) return 5;
        const auto n=static_cast<std::uint32_t>(out.size());
        if(std::fwrite(&n,sizeof n,1,stdout)!=1 || std::fwrite(out.data(),1,n,stdout)!=n || std::fflush(stdout)!=0) return 6;
    }
    return 0;
}
