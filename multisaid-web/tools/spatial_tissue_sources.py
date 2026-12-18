"""Study protocols that identify the displayed Visium capture tissue stain.

Use the documented capture-slide protocol only. Staining on another section or
a general histopathology figure does not establish the stain of a deposited image.
"""
VISIUM_HE = {
    # ArrayExpress protocol explicitly links the H&E images to Space Ranger.
    'E-MTAB-13084':'https://www.ebi.ac.uk/biostudies/arrayexpress/studies/E-MTAB-13084',
    'E-MTAB-15458':'https://doi.org/10.1038/s41590-025-02267-8',
    # Deposited sample protocols or descriptions of the registered image files.
    'GSE144239':'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE144239',
    'GSE167889':'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE167889',
    'GSE173651':'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE173651',
    'GSE197023':'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE197023',
    'GSE298774':'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE298774',
    # Capture slide processing or matching spatial images in study methods.
    'GSE166948':'https://pmc.ncbi.nlm.nih.gov/articles/PMC9753231/',
    'GSE178758':'https://pmc.ncbi.nlm.nih.gov/articles/PMC8521719/',
    # Results and Fig. 3f–h confirm H&E on the capture section for Pt1.
    'GSE181297':'https://www.sciencedirect.com/science/article/pii/S0022202X22000859',
    'GSE202011':'https://pmc.ncbi.nlm.nih.gov/articles/PMC10502701/',
    'GSE241124':'https://pmc.ncbi.nlm.nih.gov/articles/PMC11452505/',
    'GSE281086':'https://pmc.ncbi.nlm.nih.gov/articles/PMC12406716/',
}


def tissue_source(dataset, record):
    species, study, sample = dataset.split(':',2)
    if study in VISIUM_HE:
        record['stain'] = 'H&E'
    if study.startswith('GSE'):
        return 'https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc='+record.get('gsm',study)
    if study == 'S-BIAD2376':
        return 'https://doi.org/10.6019/S-BIAD2376'
    return 'https://www.ebi.ac.uk/biostudies/arrayexpress/studies/'+study
