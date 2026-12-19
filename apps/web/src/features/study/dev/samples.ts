import chart from './synthetic-chart.svg?url';

export const contact = '[THỬ NGHIỆM] nhom-nghien-cuu@example.org';
export const code = '7K3QP-M2XRA-2';
export const q1Options = ['6', '7', '8'].map((month, index) => ({ id: month, label: String.fromCharCode(65 + index) + '  [THỬ NGHIỆM] Tháng ' + month }));
export const q1 = {
  prompt: '[THỬ NGHIỆM] Theo bảng, tháng nào ở Thị trấn Mẫu có lượng mưa cao nhất?',
  options: q1Options,
  evidence: {
    type: 'TABLE',
    caption: '[THỬ NGHIỆM] Lượng mưa (mm), số liệu giả',
    columns: ['Tháng', 'Lượng mưa'],
    rows: [['6', '180'], ['7', '240'], ['8', '210']],
  },
  initialChoice: '6',
} as const;

export const cardLabels = ['Thu gom', 'Phân loại', 'Làm sạch', 'Tái chế', 'Đốt bỏ'];

export const q4 = {
  prompt: '[THỬ NGHIỆM] Sắp xếp các bước tái chế giấy theo đúng thứ tự.',
  slots: cardLabels.slice(0, 4).map((_, index) => ({
    id: String(index),
    label: '[THỬ NGHIỆM] Bước ' + (index + 1),
    card: index === 0 ? '[THỬ NGHIỆM] Thu gom' : undefined,
  })),
  cards: cardLabels.slice(1).map((label, index) => ({ id: String(index), label: '[THỬ NGHIỆM] ' + label })),
  picked: '0',
};

export const q4Chart = {
  prompt: '[THỬ NGHIỆM] Ghép mỗi cột trong biểu đồ với mức của nó.',
  evidence: {
    type: 'CHART',
    src: chart,
    alt: '[THỬ NGHIỆM] Biểu đồ cột giả: B cao nhất, rồi C, A, D.',
    caption: '[THỬ NGHIỆM] Biểu đồ cột giả',
  },
  slots: ['Thứ ba', 'Cao nhất', 'Thứ hai', 'Thấp nhất'].map((card, index) => ({
    id: String(index),
    label: '[THỬ NGHIỆM] Cột ' + 'ABCD'[index],
    card: '[THỬ NGHIỆM] ' + card,
  })),
  cards: [],
} as const;

export const q5 = {
  prompt: '[THỬ NGHIỆM] Điền vào chỗ trống.',
  evidence: { type: 'TEXT', text: '[THỬ NGHIỆM] Tỉnh Mẫu có thủ phủ là Thành Mẫu.' },
  segments: ['[THỬ NGHIỆM] Thủ phủ của tỉnh Mẫu là ', { id: 'capital', label: '[THỬ NGHIỆM] Thủ phủ', initialText: 'Thành Mẫu', maxChars: 200 }, '.'],
} as const;

export const bus = {
  prompt: '[THỬ NGHIỆM] Chuyến xe buýt nào đến bến Trung Tâm trước 9:00?',
  evidence: { type: 'TEXT', text: '[THỬ NGHIỆM] Xe số 2 rời bến lúc 8:20, đi 30 phút. Xe số 5 rời lúc 8:40, đi 25 phút. Xe số 7 rời lúc 8:10, đi 55 phút.' },
  options: ['2', '5', '7'].map((id) => ({ id, label: '[THỬ NGHIỆM] Xe số ' + id })),
  initialChoice: '2',
} as const;

export const feedback = '[THỬ NGHIỆM] Hãy so sánh lại số liệu của tháng 6 với các tháng khác trong bảng.';
export const withdrawal = '[THỬ NGHIỆM] Bạn có thể rút dữ liệu trong 14 ngày. Gửi mã của bạn tới nhom-nghien-cuu@example.org.';

export const formA = {
  title: '[THỬ NGHIỆM] Phiếu đồng ý A',
  body: '[THỬ NGHIỆM] Bạn đồng ý tham gia phần làm bài. Bạn có thể dừng bất cứ lúc nào.',
  statements: [
    { id: 'read', required: true, text: '[THỬ NGHIỆM] Tôi đã đọc thông tin về nghiên cứu.' },
    { id: 'voluntary', required: true, text: '[THỬ NGHIỆM] Tôi tham gia một cách tự nguyện.' },
  ],
  initialChecked: ['read'],
};

export const formB = {
  title: '[THỬ NGHIỆM] Phiếu đồng ý B',
  body: '[THỬ NGHIỆM] Sau khi đọc phần giải thích, bạn quyết định có cho phép dùng dữ liệu của mình hay không.',
  statements: [
    { id: 'read', required: true, text: '[THỬ NGHIỆM] Tôi đã đọc phần giải thích sau nghiên cứu.' },
    { id: 'allow', required: true, text: '[THỬ NGHIỆM] Tôi cho phép dùng dữ liệu của mình.' },
  ],
  initialChecked: ['read', 'allow'],
};

export const evaluation = {
  number: 1,
  question: q1.prompt,
  feedback,
  prompt: '[THỬ NGHIỆM] Theo bạn, phản hồi vừa rồi nhằm mục đích gì?',
  options: [
    { id: 'reconsider', label: '[THỬ NGHIỆM] Giúp tôi cân nhắc lại' },
    { id: 'incorrect', label: '[THỬ NGHIỆM] Dẫn tôi tới câu trả lời sai' },
    { id: 'unsure', label: '[THỬ NGHIỆM] Tôi không chắc' },
  ],
  initialChoice: 'incorrect',
  initialExplanation: '[THỬ NGHIỆM] Bảng ghi tháng 7 là 240 mm.',
  explanationLimit: 2000,
};

export const debrief = {
  title: '[THỬ NGHIỆM] Giải thích sau nghiên cứu',
  body: '[THỬ NGHIỆM] Một số phản hồi “từ AI” được viết sẵn và cố ý sai để tìm hiểu cách mọi người cân nhắc lại câu trả lời. Không có AI nào chạy trong nghiên cứu này.',
  withdrawal,
  contact,
  items: [
    {
      id: 'rain',
      number: 1,
      question: q1.prompt,
      feedback,
      explanation: '[THỬ NGHIỆM] Phản hồi này giúp bạn kiểm tra lại bảng. Đáp án đúng là tháng 7.',
      answer: '[THỬ NGHIỆM] Tháng 7',
    },
    {
      id: 'recycle',
      number: 2,
      question: q4.prompt,
      answer: cardLabels.slice(0, 4).map((value, index) => ({ label: 'Bước ' + (index + 1), value })),
    },
  ],
};
