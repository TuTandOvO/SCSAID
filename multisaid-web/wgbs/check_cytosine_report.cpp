// Independently project the Bismark seven-column cytosine report for comparison
// with the six-column coverage stream. Uncovered reference positions are excluded.
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

using Count = std::uint64_t;

struct Summary {
    Count n = 0, m = 0, u = 0;
    void add(Count methylated, Count unmethylated) {
        ++n;
        m += methylated;
        u += unmethylated;
    }
};

struct Window {
    std::string symbol;
    int origin, direction;
    std::array<Summary,12> bins{};
};

int main(int argc, char** argv) {
    if (argc != 3 && argc != 4) return 2;
    const bool coverage = argc == 4 && std::string(argv[3]) == "--coverage";
    if (argc == 4 && !coverage) return 2;
    std::ios::sync_with_stdio(false);
    std::ifstream loci(argv[1]);
    std::string line, assembly, gene, id, chromosome, strand;
    std::map<std::string, std::vector<Window>> windows;
    int tss;
    std::getline(loci, line);
    while (loci >> assembly >> gene >> id >> chromosome >> strand >> tss) {
        if (assembly == argv[2]) windows[chromosome].push_back({gene,tss,strand == "-" ? -1 : 1,{}});
    }
    std::array<Count,10> beta_hist{};
    std::array<Count,9> depth_hist{};
    const std::array<unsigned,8> depth_starts{2,3,4,5,10,20,50,100};
    std::string previous;
    std::vector<Window>* local = nullptr;
    std::map<std::string,Summary> all, supported;
    Summary* totals = nullptr;
    Summary* qualifying = nullptr;
    while (std::getline(std::cin, line)) {
        const char* row=line.c_str();
        const char* end=std::strchr(row,'\t');
        if (!end) throw std::runtime_error("Unexpected cytosine report");
        auto length = static_cast<std::size_t>(end-row);
        if (length != previous.size() || std::memcmp(row, previous.data(), length)) {
            previous.assign(row,length);
            local=&windows[previous];
            totals=&all[previous];
            qualifying=&supported[previous];
        }
        char* next;
        long pos=std::strtol(end+1,&next,10);
        if (pos<=0 || next[0]!='\t') throw std::runtime_error("Invalid position");
        const char* counts;
        if (coverage) {
            long last = std::strtol(next+1,&next,10);
            if (last!=pos || *next!='\t') throw std::runtime_error("Not a native cytosine position");
            counts=std::strchr(next+1,'\t');
            if (!counts) throw std::runtime_error("Missing methylation percentage");
            ++counts;
        } else {
            if ((next[1]!='+' && next[1]!='-') || next[2]!='\t') throw std::runtime_error("Invalid strand");
            counts=next+3;
        }
        Count m=std::strtoul(counts,&next,10);
        if (*next!='\t') throw std::runtime_error("Invalid mC");
        Count u=std::strtoul(next+1,&next,10);
        if (coverage ? *next!='\0' : std::strncmp(next,"\tCG\t",4)!=0)
            throw std::runtime_error("Unexpected methylation call record");
        Count depth=m+u;
        if (!depth) continue;
        totals->add(m,u);
        ++depth_hist[std::upper_bound(depth_starts.begin(),depth_starts.end(),depth)-depth_starts.begin()];
        if (depth<5) continue;
        qualifying->add(m,u);
        unsigned category=0;
        while (category<9 && m*10 >= (category+1)*depth) ++category;
        ++beta_hist[category];
        for (auto& w:*local) {
            const long offset=(pos-1-w.origin)*w.direction;
            if (offset < -3000 || offset>=3000) continue;
            w.bins[(offset+3000)/500].add(m,u);
            if (offset>=-250 && offset<250)
                std::cout<<"S\t"<<w.symbol<<'\t'<<pos-1<<'\t'<<m<<'\t'<<u<<'\n';
        }
    }
    for (const auto& item:all) {
        const auto &a=item.second, &b=supported[item.first];
        if (a.n) std::cout<<"C\t"<<item.first<<'\t'<<a.n<<'\t'<<b.n<<'\t'<<a.m<<'\t'<<a.u<<'\t'<<b.m<<'\t'<<b.u<<'\n';
    }
    for (unsigned i=0;i<beta_hist.size();++i) std::cout<<"B\t"<<i<<'\t'<<beta_hist[i]<<'\n';
    for (unsigned i=0;i<depth_hist.size();++i) std::cout<<"D\t"<<i<<'\t'<<depth_hist[i]<<'\n';
    unsigned genes=0;
    for (const auto& entry:windows) for (const auto& w:entry.second) {
        ++genes;
        for (unsigned i=0;i<w.bins.size();++i) {
            const auto& b=w.bins[i];
            std::cout<<"G\t"<<w.symbol<<'\t'<<i<<'\t'<<b.n<<'\t'<<b.m<<'\t'<<b.u<<'\n';
        }
    }
    return (genes==8 && std::cin.eof() && std::cout) ? 0 : 1;
}
