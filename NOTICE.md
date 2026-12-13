# Sensometer

The plugin code is MIT licensed. The compact model uses a projection of English word embeddings from BAAI/bge-base-en-v1.5 and the Lancaster sensorimotor norms. It pools learned features over an English sentence. Each sense that meets its threshold contributes to the map. The editor normally displays the strongest match.

## Lancaster sensorimotor norms

Lynott, D., Connell, L., Brysbaert, M., Brand, J., and Carney, J. (2020). The Lancaster Sensorimotor Norms. Behavior Research Methods, 52, 1271–1291.
https://doi.org/10.3758/s13428-019-01316-z
https://osf.io/48wsc/
CC BY 4.0 https://creativecommons.org/licenses/by/4.0/

Entry labels were normalized and ratings rounded. The six perceptual dimensions contributed to the learned, quantized token features.

## BGE-base English v1.5

Beijing Academy of Artificial Intelligence, https://huggingface.co/BAAI/bge-base-en-v1.5
FlagEmbedding, https://github.com/FlagOpen/FlagEmbedding
MIT License

Copyright (c) 2022 staoxiao

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Optional contextual model

The plugin includes the v20 LoRA adapter and classifier, BGE vocabulary and adapted Lancaster ratings. Selecting the contextual model retrieves the quantized BGE-base English v1.5 weights from https://huggingface.co/Xenova/bge-base-en-v1.5. The plugin applies the adapter locally.
