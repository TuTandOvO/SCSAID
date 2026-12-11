// Count one deduplicated ATAC fragment per overlapping disjoint BED0 peak.
#include <algorithm>
#include <array>
#include <charconv>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <unordered_map>
#include <unordered_set>
#include <vector>
#include <zlib.h>

struct Peak {
    int start;
    int end;
    unsigned row;
    std::unordered_map<unsigned, unsigned> counts;
};

static int coordinate(std::string_view text) {
    int value = 0;
    const auto result = std::from_chars(text.data(), text.data() + text.size(), value);
    if (result.ec != std::errc() || result.ptr != text.data() + text.size() || value < 0) {
        throw std::runtime_error("Invalid nonnegative integer in fragments");
    }
    return value;
}

static std::array<std::string_view, 5> fragment_fields(std::string_view row) {
    std::array<std::string_view, 5> result;
    for (unsigned column = 0; column < result.size(); ++column) {
        const auto tab = row.find('\t');
        if ((tab == row.npos) != (column == result.size() - 1)) {
            throw std::runtime_error("Expected five ATAC fragment columns");
        }
        result[column] = row.substr(0, tab);
        if (tab != row.npos) row.remove_prefix(tab + 1);
    }
    return result;
}

static void count_fragments(const char* fragment_path, const char* peaks_path,
                            const char* cell_path, const char* output_path) {
    std::ifstream peak_file(peaks_path), cell_file(cell_path);
    std::ofstream output(output_path);
    if (!peak_file || !cell_file || !output) throw std::runtime_error("Could not open count axis or output");
    std::unordered_map<std::string, std::vector<Peak>> by_chrom;
    std::unordered_set<unsigned> peak_ids;
    std::string chrom;
    int start, end;
    unsigned peak_row;
    while (peak_file >> chrom >> start >> end >> peak_row) {
        if (start < 0 || end <= start || !peak_ids.insert(peak_row).second) {
            throw std::runtime_error("Invalid or duplicate peak");
        }
        by_chrom[chrom].push_back(Peak{start, end, peak_row, {}});
    }
    if (!peak_file.eof() || peak_ids.empty()) throw std::runtime_error("Incomplete peak axis");
    for (auto& item : by_chrom) {
        auto& peaks = item.second;
        std::sort(peaks.begin(), peaks.end(), [](const auto& a, const auto& b) { return a.start < b.start; });
        for (size_t index = 1; index < peaks.size(); ++index) {
            if (peaks[index - 1].end > peaks[index].start) throw std::runtime_error("Overlapping peak intervals");
        }
    }
    std::unordered_map<std::string, unsigned> cells;
    std::string barcode;
    while (cell_file >> barcode) {
        const auto index = static_cast<unsigned>(cells.size());
        if (!cells.emplace(barcode, index).second) throw std::runtime_error("Duplicate retained barcode");
    }
    if (!cell_file.eof() || cells.empty()) throw std::runtime_error("Incomplete cell axis");

    gzFile stream = gzopen(fragment_path, "rb");
    if (stream == nullptr) throw std::runtime_error("Could not open fragment gzip");
    gzbuffer(stream, 1U << 20);
    try {
        std::array<char, 65536> buffer;
        std::unordered_set<std::string> chromosomes;
        std::unordered_set<uint64_t> same_start_fragments;
        std::unordered_set<unsigned> seen_cells;
        std::string current_chrom;
        size_t first_peak = 0;
        std::vector<Peak>* active_peaks = nullptr;
        int previous_start = -1;
        uint64_t rows = 0, retained = 0, peak_overlap = 0, assignments = 0, supported_multiple = 0;
        auto finalize_peak = [&](Peak& peak) {
            for (const auto& entry : peak.counts) {
                output << entry.first << '\t' << peak.row << '\t' << entry.second << '\n';
            }
            peak.counts.clear();
        };
        auto finalize_chromosome = [&]() {
            if (active_peaks != nullptr) {
                for (; first_peak < active_peaks->size(); ++first_peak) finalize_peak((*active_peaks)[first_peak]);
            }
        };
        while (gzgets(stream, buffer.data(), static_cast<int>(buffer.size())) != nullptr) {
            std::string_view row(buffer.data());
            if (row.empty() || row.back() != '\n') throw std::runtime_error("Overlong or incomplete fragment record");
            row.remove_suffix(1);
            if (row.empty()) throw std::runtime_error("Empty fragment record");
            if (row.front() == '#') continue;
            const auto f = fragment_fields(row);
            start = coordinate(f[1]);
            end = coordinate(f[2]);
            int support = coordinate(f[4]);
            if (f[0].empty() || f[3].empty() || end <= start || support <= 0) {
                throw std::runtime_error("Invalid fragment coordinates, barcode or support");
            }
            ++rows;
            if (f[0] != current_chrom) {
                finalize_chromosome();
                current_chrom.assign(f[0]);
                if (!chromosomes.insert(current_chrom).second) throw std::runtime_error("Noncontiguous fragment chromosome");
                const auto peaks = by_chrom.find(current_chrom);
                active_peaks = peaks == by_chrom.end() ? nullptr : &peaks->second;
                first_peak = 0;
                previous_start = -1;
            }
            if (start < previous_start) throw std::runtime_error("Unsorted fragment starts");
            if (start != previous_start) {
                same_start_fragments.clear();
                previous_start = start;
            }
            const auto cell = cells.find(std::string(f[3]));
            if (cell == cells.end()) continue;
            ++retained;
            supported_multiple += support > 1;
            seen_cells.insert(cell->second);
            const auto key = (static_cast<uint64_t>(end) << 32) | cell->second;
            if (!same_start_fragments.insert(key).second) throw std::runtime_error("Duplicate retained fragment");
            if (active_peaks == nullptr) continue;
            auto& peaks = *active_peaks;
            while (first_peak < peaks.size() && peaks[first_peak].end <= start) {
                finalize_peak(peaks[first_peak++]);
            }
            if (first_peak < peaks.size() && peaks[first_peak].start < end) ++peak_overlap;
            for (size_t index = first_peak; index < peaks.size() && peaks[index].start < end; ++index) {
                ++peaks[index].counts[cell->second];
                ++assignments;
            }
        }
        int status = 0;
        gzerror(stream, &status);
        if (!gzeof(stream) || (status != Z_OK && status != Z_STREAM_END)) {
            throw std::runtime_error("Incomplete or invalid fragment gzip");
        }
        finalize_chromosome();
        output.close();
        if (!output || rows == 0 || retained == 0) throw std::runtime_error("Missing counted fragments or output");
        std::cout << "source_fragment_rows\t" << rows
                  << "\nretained_fragment_rows\t" << retained
                  << "\nretained_rows_with_multiple_read_support\t" << supported_multiple
                  << "\nretained_fragment_barcodes_seen\t" << seen_cells.size()
                  << "\nretained_fragments_overlapping_peaks\t" << peak_overlap
                  << "\npeak_fragment_assignments\t" << assignments << '\n';
    } catch (...) {
        gzclose(stream);
        throw;
    }
    if (gzclose(stream) != Z_OK) throw std::runtime_error("Fragment gzip did not finish cleanly");
}

int main(int argc, char** argv) {
    if (argc != 5) {
        std::cerr << "Usage: counter FRAGMENTS.gz PEAK_AXIS.tsv CELL_BARCODES.tsv COUNTS.tsv\n";
        return 2;
    }
    try {
        count_fragments(argv[1], argv[2], argv[3], argv[4]);
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
    return 0;
}
