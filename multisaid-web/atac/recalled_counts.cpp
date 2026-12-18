// Recount disjoint, zero-based re-called peaks from GEO fragments. Compare
// each candidate counting convention with every published cell depth.
#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <vector>
#include <zlib.h>

using namespace std;
struct Peak { int start, end, index; };

static void check(bool ok,const char *why) {
    if (!ok) throw runtime_error(why);
}

int main(int argc,char **argv) try {
    check(argc==5,"Expected cell table, peak table, fragment file, output prefix");
    ifstream cells(argv[1]), peaks(argv[2]);
    unordered_map<string,int> rows;
    unordered_map<string,vector<Peak>> axis;
    vector<uint32_t> target;
    string bc,chr;
    uint32_t depth;
    int lo,hi,n=0;
    while (cells>>bc>>depth) {
        check(rows.emplace(bc,rows.size()).second,"Repeated barcode");
        target.push_back(depth);
    }
    while (peaks>>chr>>lo>>hi) {
        auto &v=axis[chr];
        check(lo>=0 && lo<hi && (v.empty() || v.back().end<=lo),"Invalid or overlapping peak");
        v.push_back({lo,hi,n++});
    }
    check(cells.eof() && peaks.eof() && n>0 && !target.empty(),"Incomplete axes");
    const int nc=target.size();
    vector<array<uint16_t,4>> counts(size_t(nc)*n);
    vector<array<uint32_t,4>> totals(nc);
    gzFile input=gzopen(argv[3],"rb");
    check(input,"Missing fragments");
    gzbuffer(input,1<<20);
    char line[2048];
    uint64_t examined=0,retained=0;
    while (gzgets(input,line,sizeof line)) {
        if (line[0]=='#') continue;
        char *a=strchr(line,'\t'),*b=a?strchr(a+1,'\t'):nullptr,*c=b?strchr(b+1,'\t'):nullptr;
        char *d=c?strchr(c+1,'\t'):nullptr;
        check(d && strchr(d+1,'\n'),"Invalid fragment");
        examined++;
        *d=0;
        auto pos=rows.find(c+1);
        if (pos==rows.end()) continue;
        retained++;
        *a=*b=*c=0;
        auto section=axis.find(line);
        if (section==axis.end()) continue;
        int cell=pos->second;
        const auto &v=section->second;
        int start=atoi(a+1),end=atoi(b+1);
        check(start>=0 && end>start,"Invalid fragment interval");
        auto p=lower_bound(v.begin(),v.end(),start,[](const Peak &x,int base){return x.end<=base;});
        for (;p!=v.end() && p->start<end;++p) {
            const int left=start>=p->start,right=end<=p->end;
            const int mid=start+(end-start)/2;
            const int increment[]={1,left+right,left||right,mid>=p->start && mid<p->end};
            auto &tuple=counts[size_t(cell)*n+p->index];
            for (int i=0;i<4;++i) {
                check(tuple[i]+increment[i]<65536,"Count overflow");
                tuple[i]+=increment[i];
                totals[cell][i]+=increment[i];
            }
        }
    }
    check(gzeof(input) && gzclose(input)==Z_OK,"Incomplete fragment file");
    const char *methods[]={"overlap","endpoints","one_or_both_ends","midpoint"};
    int method=-1;
    cout<<"Records "<<examined<<" retained "<<retained<<endl;
    for (int m=0;m<4;++m) {
        int mismatches=0;
        uint64_t total=0;
        for (int i=0;i<nc;++i) {
            mismatches+=totals[i][m]!=target[i];
            total+=totals[i][m];
        }
        cout<<methods[m]<<" total "<<total<<" mismatched nuclei "<<mismatches<<endl;
        if (!mismatches) {
            check(method<0,"Ambiguous archived depth convention");
            method=m;
        }
    }
    check(method>=0,"Recount does not reproduce the published depths");
    ofstream output(string(argv[4])+".u16",ios::binary);
    for (const auto &tuple:counts) output.write(reinterpret_cast<const char *>(&tuple[method]),2);
    output.close();
    check(bool(output),"Could not save counts");
    ofstream tag(string(argv[4])+".method");
    tag<<methods[method]<<endl;
    return 0;
} catch(const exception &e) {
    cerr<<e.what()<<endl;
    return 1;
}
