import Foundation

/// 五维评分。卡片左下那五根条就是它。
///
/// 用结构体而不是 `[Double]`：字段名自带含义，写到模板时不用记下标。
struct BeanDims: Codable, Hashable {
    var acidity: Double = 0      // 酸质
    var sweetness: Double = 0    // 甜感
    var body: Double = 0         // 醇厚度
    var aftertaste: Double = 0   // 余韵
    var clean: Double = 0        // 干净度

    static let labels = ["酸质", "甜感", "醇厚度", "余韵", "干净度"]

    /// 给模板用的顺序数组。
    var values: [Double] { [acidity, sweetness, body, aftertaste, clean] }

    subscript(index: Int) -> Double {
        get {
            switch index {
            case 0: return acidity
            case 1: return sweetness
            case 2: return body
            case 3: return aftertaste
            default: return clean
            }
        }
        set {
            let v = min(10, max(0, newValue))
            switch index {
            case 0: acidity = v
            case 1: sweetness = v
            case 2: body = v
            case 3: aftertaste = v
            default: clean = v
            }
        }
    }

    /// 全部为零说明没填过。卡面上这种情况不该画一堆空条，要隐藏整块。
    var isEmpty: Bool {
        values.allSatisfy { $0 <= 0 }
    }
}
