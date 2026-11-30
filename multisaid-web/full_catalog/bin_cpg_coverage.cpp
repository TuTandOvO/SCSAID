#include <zlib.h>

#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string>
#include <unordered_set>

namespace {
constexpr std::uint32_t width = 10000;
constexpr std::uint32_t minimum_depth = 5;

struct Tile {
    std::uint32_t start = 0;
    std::uint32_t last = 0;
    std::uint64_t covered = 0;
    std::uint64_t methylated = 0;
    std::uint64_t unmethylated = 0;
    std::uint64_t supported = 0;
    std::uint64_t supported_methylated = 0;
    std::uint64_t supported_unmethylated = 0;

    void add(std::uint32_t position, std::uint32_t m, std::uint32_t u) {
        last = position;
        ++covered;
        methylated += m;
        unmethylated += u;
        if (std::uint64_t{m} + u >= minimum_depth) {
            ++supported;
            supported_methylated += m;
            supported_unmethylated += u;
        }
    }

    void write(const std::string& chromosome) const {
        if (covered) {
            std::cout << chromosome << '\t' << start << '\t' << last
                      << '\t' << covered << '\t' << methylated << '\t'
                      << unmethylated << '\t' << supported << '\t'
                      << supported_methylated << '\t' << supported_unmethylated << '\n';
        }
    }
};

std::uint32_t integer(const char*& start, char delimiter) {
    constexpr auto maximum = std::numeric_limits<std::uint32_t>::max();
    std::uint32_t value = 0;
    const char* end = start;
    for (; *end >= '0' && *end <= '9'; ++end) {
        auto digit = static_cast<unsigned>(*end - '0');
        if (value > (maximum - digit) / 10) throw std::runtime_error("Count or coordinate overflows");
        value = value * 10 + digit;
    }
    if (end == start || *end != delimiter) throw std::runtime_error("Malformed integer field");
    start = end + 1;
    return value;
}

void aggregate(gzFile source, std::uint64_t& line_number) {
    if (gzbuffer(source, 1 << 20) != 0) throw std::runtime_error("Cannot allocate gzip buffer");
    char line[2048];
    std::string chromosome;
    std::unordered_set<std::string> chromosomes;
    Tile tile;
    while (gzgets(source, line, sizeof(line)) != nullptr) {
        ++line_number;
        const char* name_end = std::strchr(line, '\t');
        if (!name_end || name_end == line) throw std::runtime_error("Missing chromosome");
        const char* field = name_end + 1;
        const std::uint32_t position = integer(field, '\t');
        if (integer(field, '\t') != position) throw std::runtime_error("Expected a single CpG coordinate");
        const char* percent_end = std::strchr(field, '\t');
        if (!percent_end || percent_end == field) throw std::runtime_error("Missing methylation percentage");
        field = percent_end + 1;
        const std::uint32_t m = integer(field, '\t');
        const std::uint32_t u = integer(field, '\n');
        if (*field != '\0' || (!m && !u)) throw std::runtime_error("Malformed coverage row or empty CpG site");

        const auto name_length = static_cast<std::size_t>(name_end - line);
        if (chromosome.size() != name_length || chromosome.compare(0, name_length, line, name_length)) {
            tile.write(chromosome);
            chromosome.assign(line, name_length);
            if (!chromosomes.insert(chromosome).second) throw std::runtime_error("Repeated chromosome block");
            tile = Tile{};
        }
        if (position <= tile.last) throw std::runtime_error("CpG positions must be unique and increasing");
        auto start = (position - 1) / width * width;
        if (start != tile.start) {
            tile.write(chromosome);
            tile = Tile{};
            tile.start = start;
        }
        tile.add(position, m, u);
    }
    int status;
    const char* error = gzerror(source, &status);
    if (!gzeof(source) || status != Z_OK) throw std::runtime_error(error);
    if (!line_number) throw std::runtime_error("Empty coverage file");
    tile.write(chromosome);
    if (!std::cout) throw std::runtime_error("Failed to write methylation tiles");
}
} // namespace

int main(int argc, char** argv) {
    if (argc != 2) {
        std::cerr << "Usage: bin_cpg_coverage COVERAGE.gz\n";
        return 2;
    }
    std::ios::sync_with_stdio(false);
    gzFile source = gzopen(argv[1], "rb");
    if (!source) {
        std::cerr << "Cannot open " << argv[1] << '\n';
        return 1;
    }
    std::uint64_t line_number = 0;
    try {
        aggregate(source, line_number);
    } catch (const std::exception& error) {
        std::cerr << argv[1] << ':' << line_number << ": " << error.what() << '\n';
        gzclose(source);
        return 1;
    }
    return gzclose(source) == Z_OK ? 0 : 1;
}
