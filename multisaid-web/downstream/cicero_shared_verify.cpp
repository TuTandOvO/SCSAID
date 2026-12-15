// Independently subtract each deposited endpoint from the sparse count matrix.
// Build with c++ -std=c++17 -O3 cicero_shared_verify.cpp -lz -o verify-ccre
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

using namespace std;
using index_t = uint32_t;

static void check(bool ok, const char* reason) {
    if (!ok) throw runtime_error(reason);
}

static index_t number(string_view token) {
    index_t n;
    auto end = token.data() + token.size();
    const auto result = from_chars(token.data(), end, n);
    check(result.ec == errc() && result.ptr == end, "Invalid fragment field");
    return n;
}

static vector<index_t> read_array(ifstream& in, size_t size) {
    vector<index_t> data(size);
    in.read(reinterpret_cast<char*>(data.data()), size*sizeof(index_t));
    check(in.good(), "Truncated matrix");
    return data;
}

struct Interval {index_t start, end, id;};

static void verify(char** argv) {
    ifstream peaks(argv[1]), cells(argv[2]), counts(argv[3], ios::binary);
    check(peaks && cells && counts, "Missing verification inputs");
    string text;
    check(getline(peaks, text) && text == "chrom\tstart0\tend0", "Invalid element header");
    unordered_map<string, vector<Interval>> axis;
    string chrom, id, barcode;
    index_t a, b, n = 0;
    while (peaks >> chrom >> a >> b) {
        auto& block = axis[chrom];
        check(a < b && (block.empty() || block.back().end <= a), "Overlapping elements");
        block.push_back({a, b, n++});
    }
    check(peaks.eof() && n > 0, "Invalid element table");
    check(getline(cells, text) && text == "cell_id\tsource_barcode", "Invalid cell header");
    unordered_map<string, index_t> labels;
    while (cells >> id >> barcode) {
        check(id == string(argv[5])+"::"+barcode, "Mismatched barcode");
        check(labels.emplace(barcode, labels.size()).second, "Duplicate barcode");
    }
    check(cells.eof() && !labels.empty(), "Invalid cell table");
    auto ptr = read_array(counts, labels.size()+1);
    check(ptr.front()==0 && is_sorted(ptr.begin(), ptr.end()) &&
          static_cast<uint64_t>(ptr.back())*8 + ptr.size()*4 ==
          static_cast<uint64_t>(counts.seekg(0, ios::end).tellg()), "Invalid sparse row pointers");
    counts.seekg(ptr.size()*4);
    const auto indices = read_array(counts, ptr.back());
    auto remaining = read_array(counts, ptr.back());
    for (size_t i=0; i<labels.size(); ++i) {
        for (index_t j=ptr[i]; j<ptr[i+1]; ++j) {
            check(indices[j]<n && (j==ptr[i] || indices[j-1]<indices[j]) && remaining[j]>0,
                  "Invalid sparse entry");
        }
    }

    gzFile stream = gzopen(argv[4], "rb");
    check(stream != nullptr, "Missing fragment archive");
    try {
        gzbuffer(stream, 1U<<20);
        array<char, 65536> buffer;
        unordered_set<string> seen;
        unordered_set<uint64_t> same_start;
        const vector<Interval>* regions = nullptr;
        string current;
        uint64_t rows=0, retained=0, assigned=0;
        index_t previous=0;
        while (gzgets(stream,buffer.data(),static_cast<int>(buffer.size()))) {
            string_view line(buffer.data());
            check(!line.empty() && line.back()=='\n', "Partial record");
            if (line.front()=='#') {
                check(rows==0, "Late fragment header");
                continue;
            }
            line.remove_suffix(1);
            auto field = [&]() {
                size_t offset = line.find('\t');
                check(offset != line.npos && offset > 0, "Malformed fragment record");
                auto result = line.substr(0,offset);
                line.remove_prefix(offset+1);
                return result;
            };
            auto contig=field();
            a=number(field());
            b=number(field());
            auto cell=field();
            check(a<b && number(line)>0, "Invalid interval or support");
            ++rows;
            if (contig!=current) {
                current.assign(contig);
                check(seen.insert(current).second, "Repeated chromosome block");
                auto it=axis.find(current);
                regions=it==axis.end()? nullptr : &it->second;
                previous=0;
                same_start.clear();
            }
            check(a>=previous, "Unsorted fragments");
            if (a!=previous) same_start.clear();
            previous=a;
            auto found=labels.find(string(cell));
            if (found==labels.end()) continue;
            ++retained;
            const auto i=found->second;
            check(same_start.insert((uint64_t(b)<<32)|i).second, "Duplicate retained fragment");
            if (!regions) continue;
            for (index_t cut:{a,b-1}) {
                // First element ending strictly after the cut, then check its left edge.
                auto f=lower_bound(regions->begin(),regions->end(),cut+1,
                    [](const Interval& region,index_t target){ return region.end<target; });
                if (f==regions->end() || f->start>cut) continue;
                auto end=indices.begin()+ptr[i+1];
                auto hit=lower_bound(indices.begin()+ptr[i],end,f->id);
                check(hit!=end && *hit==f->id, "Unexpected cell-element count");
                auto& value=remaining[hit-indices.begin()];
                check(value>0, "Too many insertions for a cell and element");
                --value;
                ++assigned;
            }
        }
        int error=Z_OK;
        gzerror(stream,&error);
        check(gzeof(stream) && (error==Z_STREAM_END || error==Z_OK), "Archive integrity failure");
        for (const auto& block:axis) check(seen.count(block.first)>0, "Missing chromosome");
        check(all_of(remaining.begin(),remaining.end(),[](index_t v){return v==0;}), "Unmatched sparse count");
        cout<<rows<<' '<<retained<<' '<<assigned<<' '<<ptr.back()<<' '<<n<<' '<<labels.size()<<'\n';
    } catch (...) {
        gzclose(stream);
        throw;
    }
    check(gzclose(stream)==Z_OK, "Could not close archive");
}

int main(int argc,char** argv) {
    try {
        check(argc==6,"Usage: verify-ccre elements.tsv cells.tsv counts.u32 fragments.tsv.gz GSM");
        verify(argv);
    } catch (const exception& e) {
        cerr<<e.what()<<'\n';
        return 1;
    }
}
