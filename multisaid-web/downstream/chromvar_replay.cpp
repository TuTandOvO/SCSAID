// Independent integer replay of chromVAR 1.28 deviations from retained fragments.
// This never calls the scoring library or materializes background-by-cell matrices.
#include <Rcpp.h>
#include <cmath>
#include <cstdint>
#include <vector>

// [[Rcpp::export]]
Rcpp::List replay_chromvar(Rcpp::S4 cell_peak, Rcpp::S4 peak_motif, Rcpp::IntegerMatrix background) {
    const Rcpp::IntegerVector shape = cell_peak.slot("Dim"), hits = peak_motif.slot("Dim");
    const Rcpp::IntegerVector cell_id = cell_peak.slot("i"), peak_ptr = cell_peak.slot("p"),
        peak_id = peak_motif.slot("i"), motif_ptr = peak_motif.slot("p");
    const Rcpp::NumericVector counts = cell_peak.slot("x");
    const int cells = shape[0], peaks = shape[1], motifs = hits[1], draws = background.ncol();
    if (peaks != hits[0] || background.nrow() != peaks || draws < 2 || cells < 2 || motifs < 1)
        Rcpp::stop("Invalid replay axes");
    std::vector<int64_t> cell_total(cells), peak_total(peaks), observed(cells);
    int64_t grand_total = 0;
    for (int p = 0; p < peaks; ++p) {
        for (int j = peak_ptr[p]; j < peak_ptr[p + 1]; ++j) {
            const double value = counts[j];
            if (!std::isfinite(value) || value <= 0 || value > 2147483647 || std::floor(value) != value)
                Rcpp::stop("Invalid retained fragment count");
            cell_total[cell_id[j]] += static_cast<int64_t>(value);
            peak_total[p] += static_cast<int64_t>(value);
        }
        if (peak_total[p] <= 0) Rcpp::stop("Empty retained peak");
        grand_total += peak_total[p];
    }
    for (auto depth : cell_total) if (depth <= 0) Rcpp::stop("Empty retained cell");
    for (auto b : background) if (b <= 0 || b > peaks) Rcpp::stop("Invalid background index");

    Rcpp::NumericMatrix corrected(motifs, cells), z(motifs, cells);
    std::vector<double> foreground(cells), mean(cells), m2(cells);
    for (int m = 0; m < motifs; ++m) {
        Rcpp::checkUserInterrupt();
        const int lo = motif_ptr[m], hi = motif_ptr[m + 1];
        if (hi - lo < 2) Rcpp::stop("Insufficient motif support");
        std::fill(mean.begin(), mean.end(), 0.);
        std::fill(m2.begin(), m2.end(), 0.);
        for (int draw = 0; draw <= draws; ++draw) {
            std::fill(observed.begin(), observed.end(), 0);
            int64_t pooled = 0;
            // Visit repeated background peaks with their full sampling multiplicity.
            for (int j = lo; j < hi; ++j) {
                const int p = draw ? background(peak_id[j], draw - 1) - 1 : peak_id[j];
                pooled += peak_total[p];
                for (int k = peak_ptr[p]; k < peak_ptr[p + 1]; ++k)
                    observed[cell_id[k]] += static_cast<int64_t>(counts[k]);
            }
            for (int c = 0; c < cells; ++c) {
                const double expected = static_cast<double>(pooled) * cell_total[c] / grand_total;
                const double raw = observed[c] / expected - 1.;
                if (draw == 0) {
                    foreground[c] = expected < 1. ? NA_REAL : raw;
                } else {
                    const double delta = raw - mean[c];
                    mean[c] += delta / draw;
                    m2[c] += delta * (raw - mean[c]);
                }
            }
        }
        for (int c = 0; c < cells; ++c) {
            const double diff = foreground[c] - mean[c];
            corrected(m,c) = diff;
            z(m,c) = diff / std::sqrt(m2[c] / (draws - 1));
        }
    }
    return Rcpp::List::create(Rcpp::Named("deviations") = corrected, Rcpp::Named("z_scores") = z);
}
