
import Foundation

// See the iOS release workflow for the macOS host build of these card-mapping fixtures.
@main
struct CardSpecFixtures {
    static func main() {
        let style = CardStyle(template: .thermal, size: .thermal40x30)

        // 熟豆：1–5 星评分写入文案，不进评分徽章；风味截断到卡面上限 5 个。
        let starred = CardSpec(fields: [
            "name": "野草莓", "roast": "中浅烘", "dateText": "2026.03.05", "batchCode": "R260305",
            "weightText": "250g", "roasterSignature": "某烘焙商", "story": "茉莉与桃子",
            "overallRating": 4.5, "flavors": ["茉莉", "桃子", "柑橘", "蜂蜜", "红茶", "可可"],
        ], style: style)
        precondition(starred.score == 0 && starred.dims.isEmpty)
        precondition(starred.story == "茉莉与桃子\n评分 4.5/5")
        precondition(starred.flavors == ["茉莉", "桃子", "柑橘", "蜂蜜", "红茶"])
        precondition(starred.roast == "中浅" && starred.roastFull == "中浅烘")
        precondition(starred.defaultHeaderTitle == "某烘焙商")
        precondition(!starred.isGreenBean && starred.importer.isEmpty)

        // 杯测分 50–100 进评分徽章，文案保持原样。
        let cupped = CardSpec(fields: ["name": "杯测豆", "overallRating": 86.0], style: style)
        precondition(cupped.score == 86.0 && cupped.story.isEmpty)

        // 生豆：烘焙商字段转作生豆商，头部固定 GREEN BEAN。
        let green = CardSpec(fields: [
            "isGreenBean": true, "name": "日晒_G1", "roasterSignature": "某生豆商",
            "country": "埃塞俄比亚", "region": "耶加雪菲",
        ], style: style)
        precondition(green.isGreenBean && green.importer == "某生豆商")
        precondition(green.roasterSignature.isEmpty && green.defaultHeaderTitle == "GREEN BEAN")
        precondition(green.originLine == "埃塞俄比亚 · 耶加雪菲" && green.compactOrigin == "埃塞俄比亚 · 耶加雪菲")

        // 拼配：产地一行显示配比摘要。
        let blend = CardSpec(fields: [
            "isBlend": true, "name": "拼配", "blendSummary": "埃塞 60% · 哥伦比亚 40%",
            "country": "不应出现",
        ], style: style)
        precondition(blend.isBlend && blend.originLine == "埃塞 60% · 哥伦比亚 40%")

        // 评分为 0 或超出两套量程时不写入任何内容。
        precondition(CardSpec(fields: ["overallRating": 0.0], style: style).story.isEmpty)
        precondition(CardSpec(fields: ["overallRating": 5.5], style: style).score == 0)

        // 整数星级不带小数位。
        precondition(CardSpec(fields: ["overallRating": 4.0], style: style).story == "评分 4/5")

        print("CardSpec Brew Guide field-mapping fixtures passed")
    }
}
