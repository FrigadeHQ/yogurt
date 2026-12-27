import Foundation
import Testing
@testable import YogurtKit

/// What a meeting's row says about its folders, for each way of showing them and each filter on the list.
@Suite struct RowFoldersTests {
    private let product = Folder(id: "p", name: "Product", createdAt: Date(timeIntervalSince1970: 1))
    private let hiring = Folder(id: "h", name: "Hiring", createdAt: Date(timeIntervalSince1970: 2))
    private let oneOnOnes = Folder(id: "o", name: "1:1s", createdAt: Date(timeIntervalSince1970: 3))

    @Test func aRowSaysNothingAboutFoldersUnlessAskedTo() {
        #expect(RowFolders.standard == .hidden)
        #expect(RowFolders(setting: nil) == .hidden)
        #expect(RowFolders(setting: "") == .hidden)
        #expect(RowFolders(setting: "sideways") == .hidden)
        #expect(RowFolders.hidden.named([product, hiring], listFolder: nil).isEmpty)
        #expect(RowFolders.hidden.dots([product, hiring], listFolder: nil).isEmpty)
        #expect(RowFolders.hidden.named([product, hiring], listFolder: "p").isEmpty)
        #expect(RowFolders.hidden.dots([product, hiring], listFolder: "p").isEmpty)
    }

    @Test func theSettingIsReadByItsWords() {
        #expect(RowFolders(setting: "none") == .hidden)
        #expect(RowFolders(setting: "dot") == .dot)
        #expect(RowFolders(setting: "inline") == .inline)
        #expect(RowFolders(setting: "Dot") == .dot)
    }

    @Test func dotsAreTheFirstTwoFoldersAndNoNames() {
        #expect(RowFolders.dot.dots([product], listFolder: nil) == [product])
        #expect(RowFolders.dot.dots([product, hiring, oneOnOnes], listFolder: nil) == [product, hiring])
        #expect(RowFolders.dot.named([product, hiring, oneOnOnes], listFolder: nil).isEmpty)
        #expect(RowFolders.dot.dots([], listFolder: nil).isEmpty)
    }

    @Test func namesAreEveryFolderAndNoDots() {
        #expect(RowFolders.inline.named([product, hiring, oneOnOnes], listFolder: nil) == [product, hiring, oneOnOnes])
        #expect(RowFolders.inline.dots([product, hiring, oneOnOnes], listFolder: nil).isEmpty)
    }

    @Test func aListOfOneFolderNeverShowsThatFolderInItsRows() {
        #expect(RowFolders.dot.dots([product], listFolder: "p").isEmpty)
        #expect(RowFolders.inline.named([product], listFolder: "p").isEmpty)
        // the meeting's other folders still show, and the room the filtered one leaves goes to the next
        #expect(RowFolders.dot.dots([product, hiring, oneOnOnes], listFolder: "p") == [hiring, oneOnOnes])
        #expect(RowFolders.inline.named([product, hiring], listFolder: "p") == [hiring])
    }
}
