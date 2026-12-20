#include "whisper.h"
#include <algorithm>
#include <cstdint>
#include <iostream>
#include <memory>
#include <string>
#include <thread>
#include <vector>

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    auto options = whisper_context_default_params();
    options.use_gpu = false;
    const std::unique_ptr<whisper_context, decltype(&whisper_free)> ctx(
        whisper_init_from_file_with_params(argv[1], options), whisper_free);
    if (!ctx) return 2;
    std::string header;
    while (std::getline(std::cin, header)) {
        if (header.size() < 4 || header.size() > 10 || header[2] != ' ') return 3;
        const auto lang = header.substr(0, 2);
        if (lang != "tr" && lang != "en") return 4;
        std::size_t n = 0;
        for (char c: header.substr(3)) {
            if (c < '0' || c > '9') return 5;
            n = 10*n + static_cast<unsigned>(c-'0');
        }
        if (!n || n > 720000) return 6;
        std::vector<int16_t> raw(n);
        if (!std::cin.read(reinterpret_cast<char*>(raw.data()), static_cast<std::streamsize>(n*2))) return 7;
        std::vector<float> data(n);
        std::transform(raw.begin(), raw.end(), data.begin(), [](int16_t x){return x / 32768.f;});
        auto p = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
        p.language = lang.c_str();
        p.n_threads = static_cast<int>(std::clamp(std::thread::hardware_concurrency(), 1u, 4u));
        p.no_context = true;
        p.translate = p.print_progress = p.print_realtime = p.print_timestamps = false;
        if (whisper_full(ctx.get(), p, data.data(), static_cast<int>(n))) return 8;
        std::string result;
        for (int i=0; i<whisper_full_n_segments(ctx.get()); ++i)
            result += whisper_full_get_segment_text(ctx.get(),i);
        std::replace(result.begin(),result.end(),'\n',' ');
        std::replace(result.begin(),result.end(),'\r',' ');
        std::cout << result << std::endl;
    }
}
